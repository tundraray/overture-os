import { Body, Controller, Get, Put, Req } from '@nestjs/common';

import {
  UpdateOrganisationInstructionsBodySchema,
  type OrganisationInstructions,
  type UpdateOrganisationInstructionsBody,
} from '@overture-os/contracts';

import { RouteOutcome } from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';

import { settingsResponse, SettingsService } from './settings.service';

const ORGANISATION_INSTRUCTIONS = 'organisation_instructions';

/**
 * The organisation's instruction for an administrator (agent-guidance design-server.md, KD-4, Flow 4), the key
 * `organisation_instructions` of `settings`. The body is checked by the contract schema (400 VALIDATION_FAILED,
 * nothing changes); `SettingsService` writes the key with its `admin_change`. The text is not secret (PRD): it
 * goes to the audit and the log whole.
 */
@Controller('admin/instructions')
@AdminOnly()
export class AdminInstructionsController {
  constructor(private readonly settings: SettingsService) {}

  /** `OrganisationInstructions`. */
  @Get()
  async read(): Promise<OrganisationInstructions> {
    return settingsResponse(
      await this.settings.read(ORGANISATION_INSTRUCTIONS),
    );
  }

  /** `OrganisationInstructions` after the change. */
  @RouteOutcome((after: OrganisationInstructions) => ({
    textChars: after.text.length,
  }))
  @Put()
  async update(
    @Body(new ZodValidationPipe(UpdateOrganisationInstructionsBodySchema))
    body: UpdateOrganisationInstructionsBody,
    @Req() req: AuthedRequest,
  ): Promise<OrganisationInstructions> {
    const actorId = req.user.id;
    const { after } = await this.settings.write(
      ORGANISATION_INSTRUCTIONS,
      body,
      actorId,
    );
    return settingsResponse(after);
  }
}
