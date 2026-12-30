import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Post,
  Req,
} from '@nestjs/common';

import {
  DelayMessageRequestSchema,
  type DelayedMessage,
  type DelayMessageRequest,
  type SendDelayedResponse,
} from '@overture-os/contracts';

import {
  PackageErrors,
  RouteOutcome,
  RouteRequest,
  validFields,
} from '../../common/route-logging.interceptor';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';

import { DelayedMessagesService } from './delayed-messages.service';

/**
 * The delayed messages of a conversation (composer-context design-server.md, Contract Definitions): create, send now
 * and delete. The user is the session's; a row of another answers as a missing one. The log record carries ids
 * and the term, never the message's text.
 */
@PackageErrors('THREAD_NOT_FOUND')
@Controller('threads')
export class DelayedMessagesController {
  constructor(private readonly delayed: DelayedMessagesService) {}

  @RouteRequest((body) =>
    validFields(DelayMessageRequestSchema, body, (request) => ({
      sendAt: request.sendAt,
      tools: request.tools ?? [],
    })),
  )
  @RouteOutcome((message: DelayedMessage) => ({ delayedId: message.id }))
  @Post(':threadId/delayed')
  @HttpCode(201)
  create(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(DelayMessageRequestSchema))
    body: DelayMessageRequest,
    @Req() req: AuthedRequest,
  ): Promise<DelayedMessage> {
    const ownerId = req.user.id;
    return this.delayed.create(
      threadId,
      ownerId,
      body,
      req.user.installationId,
    );
  }

  @RouteOutcome((answer: SendDelayedResponse) => ({ refusal: answer.refusal }))
  @Post(':threadId/delayed/:delayedId/send')
  @HttpCode(200)
  sendNow(
    @Param('threadId') threadId: string,
    @Param('delayedId') delayedId: string,
    @Req() req: AuthedRequest,
  ): Promise<SendDelayedResponse> {
    const ownerId = req.user.id;
    return this.delayed.sendNow(
      threadId,
      delayedId,
      ownerId,
      req.user.installationId,
    );
  }

  @Delete(':threadId/delayed/:delayedId')
  @HttpCode(204)
  remove(
    @Param('threadId') threadId: string,
    @Param('delayedId') delayedId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.delayed.remove(threadId, delayedId, ownerId);
  }
}
