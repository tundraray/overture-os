import { Body, Controller, Get, Put, Req } from '@nestjs/common';

import {
  UpdateAppearanceSettingsBodySchema,
  type AppearanceSettings,
  type UpdateAppearanceSettingsBody,
} from '@overture-os/contracts';

import { RouteOutcome } from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';

import { settingsResponse, SettingsService } from './settings.service';

const APPEARANCE_SETTINGS = 'appearance_settings';

/**
 * The organisation's theme for an administrator (theming design-preference.md, KD-2, Flow 4), the key
 * `appearance_settings` of `settings`. The body is checked by the contract schema (400 VALIDATION_FAILED, nothing
 * changes); `SettingsService` writes the key with its `admin_change`.
 */
@Controller('admin/appearance/settings')
@AdminOnly()
export class AdminAppearanceController {
  constructor(private readonly settings: SettingsService) {}

  /** `AppearanceSettings`. */
  @Get()
  async read(): Promise<AppearanceSettings> {
    return settingsResponse(await this.settings.read(APPEARANCE_SETTINGS));
  }

  /** `AppearanceSettings` after the change. */
  @RouteOutcome((after: AppearanceSettings) => ({ theme: after.theme }))
  @Put()
  async update(
    @Body(new ZodValidationPipe(UpdateAppearanceSettingsBodySchema))
    body: UpdateAppearanceSettingsBody,
    @Req() req: AuthedRequest,
  ): Promise<AppearanceSettings> {
    const actorId = req.user.id;
    const { after } = await this.settings.write(
      APPEARANCE_SETTINGS,
      body,
      actorId,
    );
    return settingsResponse(after);
  }
}
