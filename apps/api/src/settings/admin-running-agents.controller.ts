import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import {
  type RunningAgentsSettings,
  UpdateRunningAgentsSettingsBodySchema,
  type UpdateRunningAgentsSettingsBody,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';
import { SettingsService, settingsResponse } from './settings.service';
import { RouteOutcome } from '../common/route-logging.interceptor';

const RUNNING_AGENTS_SETTINGS = 'running_agents_settings';

/**
 * The limit of running agents per employee for an administrator (turn-context KD-7), the key
 * `running_agents_settings` of `settings`; the claim of the next step reads it. The body is checked by the contract
 * schema (400 VALIDATION_FAILED, nothing changes); `SettingsService` writes the key with its `admin_change`.
 */
@Controller('admin/settings/running-agents')
@AdminOnly()
export class AdminRunningAgentsController {
  constructor(private readonly settings: SettingsService) {}

  /** `RunningAgentsSettings`. */
  @Get()
  async read(): Promise<RunningAgentsSettings> {
    return settingsResponse(await this.settings.read(RUNNING_AGENTS_SETTINGS));
  }

  /** `RunningAgentsSettings` after the change. */
  @RouteOutcome((after: RunningAgentsSettings) => ({
    perEmployee: after.perEmployee,
  }))
  @Put()
  async update(
    @Body(new ZodValidationPipe(UpdateRunningAgentsSettingsBodySchema))
    body: UpdateRunningAgentsSettingsBody,
    @Req() req: AuthedRequest,
  ): Promise<RunningAgentsSettings> {
    const actorId = req.user.id;
    const { after } = await this.settings.write(
      RUNNING_AGENTS_SETTINGS,
      body,
      actorId,
    );
    return settingsResponse(after);
  }
}
