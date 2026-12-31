import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';

import { AppStore, type AppStoreScope } from '@overture-os/agents';
import {
  AppCallBodySchema,
  AppCollectionQuerySchema,
  AppConsentBodySchema,
  AppFunctionCallBodySchema,
  AppStoreBodySchema,
  type AppCallBody,
  type AppCollectionQuery,
  type AppConsentBody,
  type AppConsentState,
  type AppFunctionCallBody,
  type AppStoreBody,
  type AppStoreRecord,
  type McpAppToolResult,
} from '@overture-os/contracts';

import { httpError } from '../common/api-error';
import {
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';
import { refuseCrossSite } from '../identity/session/session.guard';

import { AppsService } from './apps.service';

/**
 * The routes of an open app: under the session of the viewer, a cross-site request refused, the app found among
 * those he sees before anything else. A record of a collection that the app does not hold answers 404
 * APP_RECORD_NOT_FOUND.
 */
@Controller('apps')
export class AppsController {
  constructor(
    private readonly apps: AppsService,
    private readonly store: AppStore,
  ) {}

  /** Whether the viewer consented to the app's active version; the owner always has. */
  @Get(':appId/consent')
  consentState(
    @Param('appId') appId: string,
    @Req() req: AuthedRequest,
  ): Promise<AppConsentState> {
    refuseCrossSite(req);
    return this.apps.consentState(req.user.id, appId);
  }

  /** The viewer consents to the version of the app he saw. */
  @Post(':appId/consent')
  @HttpCode(200)
  consent(
    @Param('appId') appId: string,
    @Body(new ZodValidationPipe(AppConsentBodySchema)) body: AppConsentBody,
    @Req() req: AuthedRequest,
  ): Promise<AppConsentState> {
    refuseCrossSite(req);
    return this.apps.consent(req.user.id, appId, body.version);
  }

  /** A function of the app run with the call's arguments as its `input`; a client gone before the end gets no answer. */
  @Post(':appId/code/:functionName')
  @HttpCode(200)
  async callFunction(
    @Param('appId') appId: string,
    @Param('functionName') functionName: string,
    @Body(new ZodValidationPipe(AppFunctionCallBodySchema))
    body: AppFunctionCallBody,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    refuseCrossSite(req);
    const gone = new AbortController();

    res.on('close', () => {
      if (!res.writableFinished) gone.abort();
    });

    const result = await this.apps.callFunction({
      viewerId: req.user.id,
      appId,
      functionName,
      args: body.args,
      threadId: body.threadId,
      projectId: body.projectId,
      installationId: req.user.installationId,
      signal: gone.signal,
    });

    if (result !== null) res.json(result);
  }

  /** A read tool of an MCP server called with the viewer's rights. */
  @Post(':appId/tools/:tool')
  @HttpCode(200)
  callTool(
    @Param('appId') appId: string,
    @Param('tool') tool: string,
    @Body(new ZodValidationPipe(AppCallBodySchema)) body: AppCallBody,
    @Req() req: AuthedRequest,
  ): Promise<McpAppToolResult> {
    refuseCrossSite(req);
    return this.apps.callTool({
      viewerId: req.user.id,
      appId,
      tool,
      args: body.args,
    });
  }

  @RouteRequest((_, query) =>
    validFields(AppCollectionQuerySchema, query, (parsed) => ({
      whereFields: Object.keys(parsed.where ?? {}),
      orderBy: parsed.orderBy,
      order: parsed.order,
    })),
  )
  @RouteOutcome((records: AppStoreRecord[]) => ({ records: records.length }))
  @Get(':appId/collections/:collection')
  async list(
    @Param('appId') appId: string,
    @Param('collection') collection: string,
    @Query(new ZodValidationPipe(AppCollectionQuerySchema))
    query: AppCollectionQuery,
    @Req() req: AuthedRequest,
  ): Promise<AppStoreRecord[]> {
    const scope = await this.scopeOf(req, appId);
    return this.store.list(scope, { collection, ...query });
  }

  @Post(':appId/collections/:collection')
  async create(
    @Param('appId') appId: string,
    @Param('collection') collection: string,
    @Body(new ZodValidationPipe(AppStoreBodySchema)) body: AppStoreBody,
    @Req() req: AuthedRequest,
  ): Promise<AppStoreRecord> {
    const scope = await this.scopeOf(req, appId);
    return this.store.create(scope, { collection, data: body.data });
  }

  @Patch(':appId/collections/:collection/:recordId')
  async update(
    @Param('appId') appId: string,
    @Param('collection') collection: string,
    @Param('recordId') id: string,
    @Body(new ZodValidationPipe(AppStoreBodySchema)) body: AppStoreBody,
    @Req() req: AuthedRequest,
  ): Promise<AppStoreRecord> {
    const scope = await this.scopeOf(req, appId);

    const answer = await this.store.update(scope, {
      collection,
      id,
      data: body.data,
    });

    if (answer.kind === 'record_not_found') {
      throw httpError('APP_RECORD_NOT_FOUND');
    }

    return answer.result;
  }

  @Delete(':appId/collections/:collection/:recordId')
  @HttpCode(204)
  async delete(
    @Param('appId') appId: string,
    @Param('collection') collection: string,
    @Param('recordId') id: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const scope = await this.scopeOf(req, appId);
    const answer = await this.store.delete(scope, { collection, id });
    if (answer.kind === 'record_not_found') {
      throw httpError('APP_RECORD_NOT_FOUND');
    }
  }

  /** The store scope of a collection route: a cross-site request refused, then the app the viewer sees. */
  private async scopeOf(
    req: AuthedRequest,
    appId: string,
  ): Promise<AppStoreScope> {
    refuseCrossSite(req);
    const app = await this.apps.personalApp(req.user.id, appId);
    return { appId: app.id, viewerId: req.user.id };
  }
}
