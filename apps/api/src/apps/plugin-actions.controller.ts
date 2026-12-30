import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  type ActionCallBody,
  ActionCallBodySchema,
  type ActionCallView,
  type PluginActions,
  type PluginActionsQuery,
  PluginActionsQuerySchema,
} from '@overture-os/contracts';
import type { Response } from 'express';
import {
  PackageErrors,
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';
import { PluginActionsService } from './plugin-actions.service';

const callOutcome = ({ call, result }: ActionCallView) => ({
  callState: call?.state ?? 'queued',
  callOutcome: result?.content.outcome ?? null,
});

/** The actions of the shipped plugins, and the presses of their buttons in a conversation of the user. */
@PackageErrors('THREAD_NOT_FOUND')
@Controller()
export class PluginActionsController {
  constructor(private readonly actions: PluginActionsService) {}

  /** Without a conversation and a project the availability says nothing of a folder. */
  @RouteOutcome((plugins: PluginActions[]) => ({ count: plugins.length }))
  @Get('plugin-actions')
  list(
    @Query(new ZodValidationPipe(PluginActionsQuerySchema))
    query: PluginActionsQuery,
    @Req() req: AuthedRequest,
  ): Promise<PluginActions[]> {
    return this.actions.list(req.user.id, query, req.user.installationId);
  }

  /** 200 with the outcome of a finished call; 202 — the press waits in the queue, or its call is still open. */
  @RouteRequest((body) =>
    validFields(ActionCallBodySchema, body, ({ callId, plugin, action }) => ({
      callId,
      plugin,
      action,
    })),
  )
  @RouteOutcome(callOutcome)
  @Post('threads/:threadId/actions')
  async press(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ActionCallBodySchema)) body: ActionCallBody,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ActionCallView> {
    const view = await this.actions.press(
      req.user.id,
      threadId,
      body,
      req.user.installationId,
    );
    res.status(view.result === null ? 202 : 200);
    return view;
  }

  @RouteOutcome(callOutcome)
  @Get('threads/:threadId/actions/:callId')
  view(
    @Param('threadId') threadId: string,
    @Param('callId') callId: string,
    @Req() req: AuthedRequest,
  ): Promise<ActionCallView> {
    return this.actions.view(req.user.id, threadId, callId);
  }
}
