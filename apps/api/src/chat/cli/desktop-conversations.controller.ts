import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';

import {
  CliActionSet,
  CliHistory,
  type DesktopAddress,
} from '@overture-os/agents';
import {
  CliEventsSchema,
  ThreadIdSchema,
  type CliActions,
  type CliEvents,
  type CliEventsResponse,
} from '@overture-os/contracts';

import { httpError, ZodValidationPipe } from '../../common';
import { DesktopSession } from '../../desktop';

const CONVERSATION_ID = new ZodValidationPipe(ThreadIdSchema);

/**
 * The conversations with a CLI the desktop app leads: what happened in them, and the actions the CLI may call. One that
 * is deleted, not the caller's, of another computer or with a model is 410 `CONVERSATION_CLOSED`.
 */
@Controller('desktop/conversations/:conversationId')
export class DesktopConversationsController {
  constructor(
    private readonly history: CliHistory,
    private readonly actionSet: CliActionSet,
  ) {}

  /** Events that do not follow the last accepted one of their run are 400 `VALIDATION_FAILED`. */
  @HttpCode(200)
  @Post('events')
  async events(
    @DesktopSession() address: DesktopAddress,
    @Param('conversationId', CONVERSATION_ID) conversationId: string,
    @Body(new ZodValidationPipe(CliEventsSchema)) batch: CliEvents,
  ): Promise<CliEventsResponse> {
    const answer = await this.history.accept(address, conversationId, batch);
    if (answer === 'closed') throw httpError('CONVERSATION_CLOSED');
    if (answer === 'gap') throw httpError('VALIDATION_FAILED');

    return answer;
  }

  @Get('actions')
  async actions(
    @DesktopSession() address: DesktopAddress,
    @Param('conversationId', CONVERSATION_ID) conversationId: string,
  ): Promise<CliActions> {
    const actions = await this.actionSet.of(address, conversationId);
    if (actions === undefined) throw httpError('CONVERSATION_CLOSED');

    return actions;
  }
}
