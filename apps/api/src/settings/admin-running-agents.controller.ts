import { Body, Controller, Get, Inject, Put, Req } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  type RunningAgentsSettings,
  UpdateRunningAgentsSettingsBodySchema,
  type UpdateRunningAgentsSettingsBody,
} from '@overture-os/contracts';
import { loggedRoute } from '../common/logged-route';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';
import { SettingsService, settingsResponse } from './settings.service';

const RUNNING_AGENTS_SETTINGS = 'running_agents_settings';

/**
 * The limit of running agents per employee for an administrator (turn-context KD-7), the key
 * `running_agents_settings` of `settings`; the claim of the next step reads it. The body is checked by the contract
 * schema (400 VALIDATION_FAILED, nothing changes); `SettingsService` writes the key with its `admin_change`.
 */
@Controller('admin/settings/running-agents')
@AdminOnly()
export class AdminRunningAgentsController {
  private readonly logger: Logger;

  constructor(
    private readonly settings: SettingsService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'settings.routes' });
  }

  /** `RunningAgentsSettings`. */
  @Get()
  read(@Req() req: AuthedRequest): Promise<RunningAgentsSettings> {
    return loggedRoute(this.logger, {
      route: 'GET /admin/settings/running-agents',
      fields: { actorId: req.user.id },
      work: async () =>
        settingsResponse(await this.settings.read(RUNNING_AGENTS_SETTINGS)),
    });
  }

  /** `RunningAgentsSettings` after the change. */
  @Put()
  update(
    @Body(new ZodValidationPipe(UpdateRunningAgentsSettingsBodySchema))
    body: UpdateRunningAgentsSettingsBody,
    @Req() req: AuthedRequest,
  ): Promise<RunningAgentsSettings> {
    const actorId = req.user.id;
    return loggedRoute(this.logger, {
      route: 'PUT /admin/settings/running-agents',
      fields: { actorId },
      work: async () => {
        const { after } = await this.settings.write(
          RUNNING_AGENTS_SETTINGS,
          body,
          actorId,
        );
        return settingsResponse(after);
      },
      outcomeOf: (after) => ({ perEmployee: after.perEmployee }),
    });
  }
}
