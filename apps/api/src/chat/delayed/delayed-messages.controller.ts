import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  type DelayedMessage,
  type DelayMessageRequest,
  DelayMessageRequestSchema,
  type SendDelayedResponse,
} from '@overture-os/contracts';
import { loggedRoute } from '../../common/logged-route';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import type { AuthedRequest } from '../../identity/auth-user';
import { chatRoute, type Command } from '../chat.errors';
import { DelayedMessagesService } from './delayed-messages.service';

/**
 * The delayed messages of a conversation (composer-context design-server.md, Contract Definitions): create, send now
 * and delete. The employee is the session's; a row of another answers as a missing one. The log record carries ids
 * and the term, never the message's text.
 */
@Controller('threads')
export class DelayedMessagesController {
  private readonly logger: Logger;

  constructor(
    private readonly delayed: DelayedMessagesService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.delayed' });
  }

  @Post(':threadId/delayed')
  @HttpCode(201)
  create(
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(DelayMessageRequestSchema))
    body: DelayMessageRequest,
    @Req() req: AuthedRequest,
  ): Promise<DelayedMessage> {
    const ownerId = req.user.id;
    return this.run({
      route: 'POST /threads/:threadId/delayed',
      fields: {
        ownerId,
        threadId,
        sendAt: body.sendAt,
        ...(body.recordId === undefined ? {} : { recordId: body.recordId }),
      },
      work: () => this.delayed.create(threadId, ownerId, body),
      outcomeOf: (message) => ({ delayedId: message.id }),
    });
  }

  @Post(':threadId/delayed/:delayedId/send')
  @HttpCode(200)
  sendNow(
    @Param('threadId') threadId: string,
    @Param('delayedId') delayedId: string,
    @Req() req: AuthedRequest,
  ): Promise<SendDelayedResponse> {
    const ownerId = req.user.id;
    return this.run({
      route: 'POST /threads/:threadId/delayed/:delayedId/send',
      fields: { ownerId, threadId, delayedId },
      work: () => this.delayed.sendNow(threadId, delayedId, ownerId),
      outcomeOf: (answer) => ({ refusal: answer.refusal }),
    });
  }

  @Delete(':threadId/delayed/:delayedId')
  @HttpCode(204)
  remove(
    @Param('threadId') threadId: string,
    @Param('delayedId') delayedId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    const ownerId = req.user.id;
    return this.run({
      route: 'DELETE /threads/:threadId/delayed/:delayedId',
      fields: { ownerId, threadId, delayedId },
      work: () => this.delayed.remove(threadId, delayedId, ownerId),
    });
  }

  private run<T>(command: Command<T>): Promise<T> {
    return loggedRoute(this.logger, command, chatRoute('THREAD_NOT_FOUND'));
  }
}
