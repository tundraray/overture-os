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
  CopyRecordBodySchema,
  CreateLibraryBodySchema,
  PluginEnabledSchema,
  RecordAudienceBodySchema,
  RollbackRecordBodySchema,
  UpdateLibraryBodySchema,
  type CopyRecordBody,
  type CopyResult,
  type CreateLibraryBody,
  type LibraryChoices,
  type PluginEnabled,
  type RecordAudienceBody,
  type RecordDetail,
  type RecordSummary,
  type RollbackRecordBody,
  type UpdateLibraryBody,
} from '@overture-os/contracts';

import {
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';

import { LibraryService } from './library.service';
import { recordFields } from './records/library-records';
import { panelServerFacts, serverFacts } from './server-facts';

/**
 * The user's library (design-library.md, KD-6). The user is only
 * `req.user`; the facts only the agents package has — usable servers — are read here and handed to
 * `LibraryService`. A number that is not a UUID is answered by the service as 404, so no route
 * parses it. Static paths come before `:id`.
 */
@Controller('library')
export class LibraryController {
  constructor(
    private readonly library: LibraryService,
    @Inject(McpAccounts) private readonly accounts: McpAccounts,
    @Inject(McpRegistry) private readonly registry: McpRegistry,
  ) {}

  /** The records the viewer sees, by name. */
  @RouteOutcome((list: RecordSummary[]) => ({ count: list.length }))
  @Get()
  async list(@Req() req: AuthedRequest): Promise<RecordSummary[]> {
    return this.library.list(
      req.user,
      await serverFacts(this.accounts, req.user.id),
    );
  }

  /** The servers usable to the user and the model of a new record. */
  @Get('choices')
  async choices(@Req() req: AuthedRequest): Promise<LibraryChoices> {
    return this.library.choices(
      req.user,
      await serverFacts(this.accounts, req.user.id),
    );
  }

  /** 404 RECORD_NOT_FOUND. */
  @RouteOutcome(recordFields)
  @Get(':id')
  async get(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<RecordDetail> {
    return this.library.get(
      req.user,
      id,
      await serverFacts(this.accounts, req.user.id),
    );
  }

  /** A personal record or a plugin of the viewer; 403 RECORD_READ_ONLY, 409 RECORD_NAME_TAKEN, 422 RECORD_REJECTED. */
  @RouteOutcome(recordFields)
  @Post()
  async create(
    @Body(new ZodValidationPipe(CreateLibraryBodySchema))
    body: CreateLibraryBody,
    @Req() req: AuthedRequest,
  ): Promise<RecordDetail> {
    return this.library.create(
      req.user,
      body,
      await serverFacts(this.accounts, req.user.id),
    );
  }

  /**
   * A record's edit or a plugin's release, whose servers come from the MCP registry; 404, 403 RECORD_READ_ONLY,
   * 409 RECORD_NAME_TAKEN / RECORD_VERSION_CONFLICT, 422.
   */
  @RouteRequest((body) =>
    validFields(UpdateLibraryBodySchema, body, ({ version }) => ({
      fromVersion: version,
    })),
  )
  @RouteOutcome((detail: RecordDetail) => ({
    ...recordFields(detail),
    records:
      detail.kind === 'plugin' ? detail.content.records.length : undefined,
    servers:
      detail.kind === 'plugin' ? detail.content.servers.length : undefined,
  }))
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateLibraryBodySchema))
    body: UpdateLibraryBody,
    @Req() req: AuthedRequest,
  ): Promise<RecordDetail> {
    return this.library.update(
      req.user,
      id,
      body,
      await panelServerFacts(this.accounts, this.registry, req.user.id),
    );
  }

  /** Who a plugin is shared with (plugins KD-6); 404, 403 RECORD_READ_ONLY / ADMIN_REQUIRED, 422 `holder_not_found`. */
  @RouteRequest((body) =>
    validFields(RecordAudienceBodySchema, body, (audience) => ({
      everyone: audience.everyone,
      roles: audience.roleIds.length,
      users: audience.userIds.length,
    })),
  )
  @RouteOutcome(recordFields)
  @Put(':id/audience')
  async setAudience(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(RecordAudienceBodySchema))
    body: RecordAudienceBody,
    @Req() req: AuthedRequest,
  ): Promise<RecordDetail> {
    return this.library.setAudience(
      req.user,
      id,
      body,
      await serverFacts(this.accounts, req.user.id),
    );
  }

  /**
   * The previous version of a plugin or of the viewer's own app made active; 404, 403 RECORD_READ_ONLY,
   * 409 RECORD_VERSION_CONFLICT.
   */
  @RouteRequest((body) =>
    validFields(RollbackRecordBodySchema, body, ({ version }) => ({
      fromVersion: version,
    })),
  )
  @RouteOutcome(recordFields)
  @Post(':id/rollback')
  @HttpCode(200)
  async rollback(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(RollbackRecordBodySchema))
    body: RollbackRecordBody,
    @Req() req: AuthedRequest,
  ): Promise<RecordDetail> {
    return this.library.rollback(
      req.user,
      id,
      body,
      await serverFacts(this.accounts, req.user.id),
    );
  }

  /** A record its lead removed from the plugin, put back (plugins KD-4); 404, 403 RECORD_READ_ONLY, 409 `own`. */
  @RouteOutcome((detail: RecordDetail) => ({
    ...recordFields(detail),
    pluginId: detail.plugin?.id ?? null,
  }))
  @Post(':id/restore')
  @HttpCode(200)
  async restore(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<RecordDetail> {
    return this.library.restore(
      req.user,
      id,
      await serverFacts(this.accounts, req.user.id),
    );
  }

  /** The viewer turns a plugin he sees on or off for himself (plugins KD-5); 404. */
  @RouteOutcome(({ enabled }: PluginEnabled) => ({ enabled }))
  @Put(':id/enabled')
  setEnabled(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PluginEnabledSchema)) body: PluginEnabled,
    @Req() req: AuthedRequest,
  ): Promise<PluginEnabled> {
    return this.library.setEnabled(req.user, id, body);
  }

  /**
   * A personal copy of a visible record (Flow 3), named in `body.language`, or with `body.pluginId` a copy of the
   * viewer's personal record into a plugin he leads; 400, 403 RECORD_READ_ONLY, 404 RECORD_NOT_FOUND, 409.
   */
  @RouteRequest((body) =>
    validFields(CopyRecordBodySchema, body, ({ language, pluginId }) => ({
      language,
      pluginId,
    })),
  )
  @RouteOutcome((copy: CopyResult) => ({
    ...recordFields(copy.record),
    droppedReferences: copy.removedAgents.length + copy.removedSkills.length,
  }))
  @Post(':id/copy')
  async copy(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CopyRecordBodySchema)) body: CopyRecordBody,
    @Req() req: AuthedRequest,
  ): Promise<CopyResult> {
    return this.library.copy(
      req.user,
      id,
      body,
      await serverFacts(this.accounts, req.user.id),
    );
  }

  /** 204; 404, 403 RECORD_READ_ONLY. */
  @Delete(':id')
  @HttpCode(204)
  delete(@Param('id') id: string, @Req() req: AuthedRequest): Promise<void> {
    return this.library.delete(req.user, id);
  }
}
