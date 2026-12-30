import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Req,
} from '@nestjs/common';

import { McpAccounts, McpRegistry } from '@overture-os/agents';
import {
  CreateRecordBodySchema,
  UpdateLibrarySettingsBodySchema,
  UpdateRecordBodySchema,
  type CreateRecordBody,
  type LibrarySettings,
  type RecordDetail,
  type RecordSummary,
  type UpdateLibrarySettingsBody,
  type UpdateRecordBody,
} from '@overture-os/contracts';

import {
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminOnly } from '../identity/admin-only.decorator';
import type { AuthedRequest } from '../identity/auth-user';

import { LibraryPanelService } from './library-panel.service';
import { LibrarySettingsService } from './library-settings';
import { recordFields } from './records/library-records';
import { panelServerFacts, serverFacts } from './server-facts';

/**
 * The library of the admin panel (design-library.md; plugins design-plugins.md, KD-8): the
 * system records and the plugins in its list, the system records on its record routes (KD-11). `@AdminOnly()` answers
 * anyone else 403 ADMIN_REQUIRED. A system record chooses from the whole MCP registry, read through `McpRegistry`
 * (ADR-0014). Static paths come before `:id`.
 */
@Controller('admin/library')
@AdminOnly()
export class AdminLibraryController {
  constructor(
    private readonly library: LibraryPanelService,
    private readonly settings: LibrarySettingsService,
    @Inject(McpAccounts) private readonly accounts: McpAccounts,
    @Inject(McpRegistry) private readonly registry: McpRegistry,
  ) {}

  /** The built-in records and the plugins not deleted, whole audience and `builtinKey`. */
  @RouteOutcome((list: RecordSummary[]) => ({ count: list.length }))
  @Get('system')
  async system(@Req() req: AuthedRequest): Promise<RecordSummary[]> {
    return this.library.panelList(
      req.user,
      await serverFacts(this.accounts, req.user.id),
    );
  }

  /**
   * A system record without an owner (KD-11); the body is POST /api/library's without a plugin, so the kind `plugin`
   * is 400 VALIDATION_FAILED. 409, 422.
   */
  @RouteOutcome(recordFields)
  @Post()
  async create(
    @Body(new ZodValidationPipe(CreateRecordBodySchema)) body: CreateRecordBody,
    @Req() req: AuthedRequest,
  ): Promise<RecordDetail> {
    return this.library.createSystem(
      req.user,
      body,
      await panelServerFacts(this.accounts, this.registry, req.user.id),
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

  /** A system record; any other — 404 RECORD_NOT_FOUND. */
  @RouteOutcome(recordFields)
  @Get(':id')
  async get(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<RecordDetail> {
    return this.library.panelGet(
      req.user,
      id,
      await serverFacts(this.accounts, req.user.id),
    );
  }

  /** A system record; any other — 404 RECORD_NOT_FOUND. 409, 422. */
  @RouteRequest((body) =>
    validFields(UpdateRecordBodySchema, body, ({ version }) => ({
      fromVersion: version,
    })),
  )
  @RouteOutcome(recordFields)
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
      await panelServerFacts(this.accounts, this.registry, req.user.id),
    );
  }

  /** 204; not a system record — 404 RECORD_NOT_FOUND, a built-in one — 422 RECORD_REJECTED `builtin`. */
  @Delete(':id')
  @HttpCode(204)
  delete(@Param('id') id: string, @Req() req: AuthedRequest): Promise<void> {
    return this.library.deleteSystem(req.user, id);
  }
}
