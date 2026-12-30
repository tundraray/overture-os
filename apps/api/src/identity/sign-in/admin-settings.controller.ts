import { Body, Controller, Get, Put, Req } from '@nestjs/common';

import {
  UpdateSignInSettingsBodySchema,
  type SignInSettings,
  type UpdateSignInSettingsBody,
} from '@overture-os/contracts';

import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import {
  settingsResponse,
  SettingsService,
} from '../../settings/settings.service';
import { AdminOnly } from '../admin-only.decorator';
import type { AuthedRequest } from '../auth-user';

import { SIGN_IN_SETTINGS } from './identity-settings';

/** Sign-in settings for an administrator (FR-26; design-identity.md, `SignInSettings`). */
@Controller('admin/settings/sign-in')
@AdminOnly()
export class AdminSettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** GET /api/admin/settings/sign-in (FR-26). */
  @Get()
  async get(): Promise<SignInSettings> {
    return settingsResponse(await this.settings.read(SIGN_IN_SETTINGS));
  }

  /**
   * 400 VALIDATION_FAILED for a value out of bounds, nothing changed; new limits act from the next request of every
   * session (AC-07.5). `SettingsService` writes `admin_change` on `sign_in_settings`.
   */
  @Put()
  async update(
    @Body(new ZodValidationPipe(UpdateSignInSettingsBodySchema))
    body: UpdateSignInSettingsBody,
    @Req() req: AuthedRequest,
  ): Promise<SignInSettings> {
    const { after } = await this.settings.write(
      SIGN_IN_SETTINGS,
      body,
      req.user.id,
    );
    return settingsResponse(after);
  }
}
