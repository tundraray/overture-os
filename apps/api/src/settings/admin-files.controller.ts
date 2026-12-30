import { Body, Controller, Get, Put, Req } from '@nestjs/common';

import {
  UpdateFileSettingsBodySchema,
  type FileSettings,
  type UpdateFileSettingsBody,
} from '@overture-os/contracts';

import { RouteOutcome } from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';

import { settingsResponse, SettingsService } from './settings.service';

const FILE_SETTINGS = 'file_settings';

/**
 * The limit of a conversation file for an administrator (conversation-files KD-3), the key `file_settings` of
 * `settings`; the upload route and `save_file` read it on every write. The body is checked by the contract schema
 * (400 VALIDATION_FAILED, nothing changes); `SettingsService` writes the key with its `admin_change`.
 */
@Controller('admin/files')
@AdminOnly()
export class AdminFilesController {
  constructor(private readonly settings: SettingsService) {}

  /** `FileSettings`. */
  @Get()
  async read(): Promise<FileSettings> {
    return settingsResponse(await this.settings.read(FILE_SETTINGS));
  }

  /** `FileSettings` after the change. */
  @RouteOutcome((after: FileSettings) => ({ maxFileMb: after.maxFileMb }))
  @Put()
  async update(
    @Body(new ZodValidationPipe(UpdateFileSettingsBodySchema))
    body: UpdateFileSettingsBody,
    @Req() req: AuthedRequest,
  ): Promise<FileSettings> {
    const actorId = req.user.id;
    const { after } = await this.settings.write(FILE_SETTINGS, body, actorId);
    return settingsResponse(after);
  }
}
