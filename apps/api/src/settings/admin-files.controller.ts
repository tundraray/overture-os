import { Body, Controller, Get, Inject, Put, Req } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  type FileSettings,
  UpdateFileSettingsBodySchema,
  type UpdateFileSettingsBody,
} from '@overture-os/contracts';
import { loggedRoute } from '../common/logged-route';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';
import { SettingsService, settingsResponse } from './settings.service';

const FILE_SETTINGS = 'file_settings';

/**
 * The limit of a conversation file for an administrator (conversation-files KD-3), the key `file_settings` of
 * `settings`; the upload route and `save_file` read it on every write. The body is checked by the contract schema
 * (400 VALIDATION_FAILED, nothing changes); `SettingsService` writes the key with its `admin_change`.
 */
@Controller('admin/files')
@AdminOnly()
export class AdminFilesController {
  private readonly logger: Logger;

  constructor(
    private readonly settings: SettingsService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'settings.routes' });
  }

  /** `FileSettings`. */
  @Get()
  read(@Req() req: AuthedRequest): Promise<FileSettings> {
    return loggedRoute(this.logger, {
      route: 'GET /admin/files',
      fields: { actorId: req.user.id },
      work: async () =>
        settingsResponse(await this.settings.read(FILE_SETTINGS)),
    });
  }

  /** `FileSettings` after the change. */
  @Put()
  update(
    @Body(new ZodValidationPipe(UpdateFileSettingsBodySchema))
    body: UpdateFileSettingsBody,
    @Req() req: AuthedRequest,
  ): Promise<FileSettings> {
    const actorId = req.user.id;
    return loggedRoute(this.logger, {
      route: 'PUT /admin/files',
      fields: { actorId },
      work: async () => {
        const { after } = await this.settings.write(
          FILE_SETTINGS,
          body,
          actorId,
        );
        return settingsResponse(after);
      },
      outcomeOf: (after) => ({ maxFileMb: after.maxFileMb }),
    });
  }
}
