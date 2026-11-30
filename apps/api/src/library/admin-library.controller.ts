import { Body, Controller, Get, Inject, Param, Put, Req } from '@nestjs/common';
import { AgentsMcp } from '@overture-os/agents';
import {
  UpdateLibrarySettingsBodySchema,
  UpdateRecordBodySchema,
  type LibrarySettings,
  type RecordDetail,
  type RecordSummary,
  type UpdateLibrarySettingsBody,
  type UpdateRecordBody,
} from '@overture-os/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';
import { LibrarySettingsService } from './library-settings';
import { LibraryPanelService } from './library-panel.service';
import { panelServerFacts, serverFacts } from './server-facts';

/**
 * The library of the admin panel (design-library.md; plugins design-plugins.md, KD-8): the
 * built-in records and the plugins in its list, the built-in records on its record routes. `@AdminOnly()` answers
 * anyone else 403 ADMIN_REQUIRED. A built-in record chooses from the whole MCP registry, read through `AgentsMcp`
 * (ADR-0014). Static paths come before `:id`.
 */
@Controller('admin/library')
@AdminOnly()
export class AdminLibraryController {
  constructor(
    private readonly library: LibraryPanelService,
    private readonly settings: LibrarySettingsService,
    @Inject(AgentsMcp) private readonly mcp: AgentsMcp,
  ) {}

  /** The built-in records and the plugins not deleted, whole audience and `builtinKey`. */
  @Get('system')
  async system(@Req() req: AuthedRequest): Promise<RecordSummary[]> {
    return this.library.panelList(
      req.user,
      await serverFacts(this.mcp, req.user.id),
    );
  }

  /** "Maximum steps" a new record starts with. */
  @Get('settings')
  getSettings(): Promise<LibrarySettings> {
    return this.settings.get();
  }

  /** 400 VALIDATION_FAILED for a value out of bounds, nothing changed. */
  @Put('settings')
  updateSettings(
    @Body(new ZodValidationPipe(UpdateLibrarySettingsBodySchema))
    body: UpdateLibrarySettingsBody,
    @Req() req: AuthedRequest,
  ): Promise<LibrarySettings> {
    return this.settings.update(req.user.id, body);
  }

  /** A built-in record; any other — 404 RECORD_NOT_FOUND. */
  @Get(':id')
  async get(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<RecordDetail> {
    return this.library.panelGet(
      req.user,
      id,
      await serverFacts(this.mcp, req.user.id),
    );
  }

  /** A built-in record; any other — 404 RECORD_NOT_FOUND. 409, 422. */
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateRecordBodySchema)) body: UpdateRecordBody,
    @Req() req: AuthedRequest,
  ): Promise<RecordDetail> {
    return this.library.updateSystem(
      req.user,
      id,
      body,
      await panelServerFacts(this.mcp, req.user.id),
    );
  }
}
