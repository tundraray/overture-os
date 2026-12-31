import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
} from '@nestjs/common';

import {
  ActionCallBodySchema,
  type ActionCallBody,
  type AppFunctionResult,
  type PluginActions,
} from '@overture-os/contracts';

import {
  PackageErrors,
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../common/route-logging.interceptor';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import type { AuthedRequest } from '../identity/auth-user';

import { PluginActionsService } from './plugin-actions.service';

/** The actions of the shipped plugins, and the presses of their buttons in a conversation of the user. */
@PackageErrors('THREAD_NOT_FOUND')
@Controller()
export class PluginActionsController {
  constructor(private readonly actions: PluginActionsService) {}

  @RouteOutcome((plugins: PluginActions[]) => ({ count: plugins.length }))
  @Get('plugin-actions')
  list(@Req() req: AuthedRequest): Promise<PluginActions[]> {
    return this.actions.list(req.user.id);
  }

  /** Answers when the action has ended, with its value. */
  @RouteRequest((body) =>
    validFields(ActionCallBodySchema, body, ({ plugin, action }) => ({
      plugin,
      action,
    })),
  )
  @HttpCode(200)
  @Post('threads/:threadId/actions')
  press(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ActionCallBodySchema)) body: ActionCallBody,
    @Req() req: AuthedRequest,
  ): Promise<AppFunctionResult | null> {
    return this.actions.press(
      req.user.id,
      threadId,
      body,
      req.user.installationId,
    );
  }
}
