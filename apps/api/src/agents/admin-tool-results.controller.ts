import { Body, Controller, Get, Put, Req } from '@nestjs/common';

import {
  UpdateToolResultSettingsBodySchema,
  type ToolResultSettings,
  type UpdateToolResultSettingsBody,
} from '@overture-os/contracts';

import { RouteOutcome } from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';
import {
  settingsResponse,
  SettingsService,
} from '../settings/settings.service';

const TOOL_RESULT_SETTINGS = 'tool_result_settings';

/** The route's log outcome: the three values. */
function settingsValues(settings: ToolResultSettings): Record<string, unknown> {
  return {
    storeFromChars: settings.storeFromChars,
    previewChars: settings.previewChars,
    readMaxTokens: settings.readMaxTokens,
  };
}

/**
 * The settings of large tool results for an administrator (tool-result-reading R-5), the key `tool_result_settings`
 * of `settings` (data-model KD-3): the threshold of a stored result, its preview and one reading page. The body is
 * checked by the contract schema (400 VALIDATION_FAILED, nothing changes); `SettingsService` writes the key with its
 * `admin_change`. The next MCP call reads the new value: no restart.
 */
@Controller('admin/tool-results')
@AdminOnly()
export class AdminToolResultsController {
  constructor(private readonly settings: SettingsService) {}

  /** `ToolResultSettings`. */
  @Get('settings')
  async read(): Promise<ToolResultSettings> {
    return settingsResponse(await this.settings.read(TOOL_RESULT_SETTINGS));
  }

  /** `ToolResultSettings` after the change. */
  @RouteOutcome(settingsValues)
  @Put('settings')
  async update(
    @Body(new ZodValidationPipe(UpdateToolResultSettingsBodySchema))
    body: UpdateToolResultSettingsBody,
    @Req() req: AuthedRequest,
  ): Promise<ToolResultSettings> {
    const actorId = req.user.id;
    const { after } = await this.settings.write(
      TOOL_RESULT_SETTINGS,
      body,
      actorId,
    );
    return settingsResponse(after);
  }
}
