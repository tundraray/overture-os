import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import type {
  CliAttachment,
  CliAttachmentEnd,
  CliTurns,
  DesktopAddress,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  CliAnswerResultSchema,
  CliTurnEventsSchema,
  CliTurnResultSchema,
  type CliAnswer,
  type CliAnswerResult,
  type CliTurnEventsResponse,
} from '@overture-os/contracts';
import { ConversationsRepository } from '@overture-os/db';

import { httpError } from '../common/api-error';

import { DesktopChannels, type CommandEnd } from './desktop-channels';

/** How long the app may take to hand an answer to its CLI. */
const ANSWER_MS = 5000;

const ConversationSchema = z.object({ conversationId: z.uuid() });

const isSame = (a: DesktopAddress, b: DesktopAddress): boolean =>
  a.ownerId === b.ownerId && a.installationId === b.installationId;

/** What the answer of the desktop app says about the turn. */
function endOf(end: CommandEnd): CliAttachmentEnd {
  switch (end.outcome) {
    case 'offline':
      return { status: 'offline' };
    case 'connection_lost':
      return { status: 'detached' };
    case 'refused':
      return {
        status: 'refused',
        reason: end.reason,
        ...(end.detail === undefined ? {} : { detail: end.detail }),
      };
    case 'tool_error':
      return { status: 'refused', reason: 'cli_failed', detail: end.text };
    case 'success':
      return (
        CliTurnResultSchema.safeParse(end.value).data ?? {
          status: 'refused',
          reason: 'cli_failed',
        }
      );
  }
}

/**
 * The CLI turns on the users' computers over the channel of the desktop app: the command a step holds open and the
 * events the app sends meanwhile. Which step is attached to a turn is known only in memory; the turn itself is in the
 * conversation's row.
 */
@Injectable()
export class DesktopTurns implements CliTurns {
  private readonly attached = new Map<string, CliAttachment>();
  private readonly logger: Logger;

  constructor(
    private readonly channels: DesktopChannels,
    @Inject(ConversationsRepository)
    private readonly conversations: ConversationsRepository,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'desktop.turns' });
  }

  async attach(attachment: CliAttachment): Promise<CliAttachmentEnd> {
    const startedAt = Date.now();
    const { address, turn, waitMs, signal } = attachment;
    const commandId = randomUUID();
    this.attached.set(turn.turnId, attachment);

    const end = endOf(
      await this.channels.send(
        address,
        { commandId, kind: 'cli_turn', timeoutMs: waitMs, body: turn },
        { waitMs, signal },
      ),
    );

    if (this.attached.get(turn.turnId) === attachment) {
      this.attached.delete(turn.turnId);
    }

    this.logger.info('desktop turn command ended', {
      ...address,
      commandId,
      turnId: turn.turnId,
      conversationId: turn.conversationId,
      executor: turn.executor,
      starts: turn.start !== undefined,
      messages: turn.messages.length,
      outcome: end.status,
      ...(end.status === 'refused' ? { reason: end.reason } : {}),
      durationMs: Date.now() - startedAt,
    });

    return end;
  }

  async answer(
    address: DesktopAddress,
    answer: CliAnswer,
    signal: AbortSignal,
  ): Promise<CliAnswerResult | 'undelivered'> {
    const startedAt = Date.now();
    const commandId = randomUUID();

    const end = await this.channels.send(
      address,
      { commandId, kind: 'cli_answer', timeoutMs: ANSWER_MS, body: answer },
      { waitMs: ANSWER_MS, signal },
    );

    const result =
      end.outcome === 'success'
        ? (CliAnswerResultSchema.safeParse(end.value).data ?? 'undelivered')
        : 'undelivered';

    this.logger.info('desktop answer command ended', {
      ...address,
      commandId,
      turnId: answer.turnId,
      requestId: answer.requestId,
      answer: answer.answer.kind,
      channel: end.outcome,
      outcome: result,
      durationMs: Date.now() - startedAt,
    });

    return result;
  }

  untilConnected(address: DesktopAddress, signal: AbortSignal): Promise<void> {
    return this.channels.opened(address, signal);
  }

  /**
   * Hands the events of a turn to its step and answers once they are stored. Without a step 409 while the turn runs:
   * the app keeps the events; 410 when the turn is over, unknown or of another computer. A body the contract does not
   * allow ends the turn and is 400.
   */
  async take(
    address: DesktopAddress,
    turnId: string,
    body: unknown,
  ): Promise<CliTurnEventsResponse> {
    const attachment = this.attached.get(turnId);
    if (attachment === undefined || !isSame(attachment.address, address)) {
      throw await this.withoutStep(address, turnId, body);
    }

    const { data: batch } = CliTurnEventsSchema.safeParse(body);
    if (batch === undefined) {
      await attachment.reject();
    } else if (batch.conversationId !== attachment.turn.conversationId) {
      throw httpError('TURN_CLOSED');
    }

    const end =
      batch === undefined ? 'invalid' : await attachment.accept(batch);

    if (end === 'detached') throw httpError('TURN_NOT_ATTACHED');
    if (end === 'invalid') {
      this.logger.warn('desktop turn events invalid', { ...address, turnId });
      throw httpError('VALIDATION_FAILED');
    }

    return end;
  }

  private async withoutStep(
    { ownerId, installationId }: DesktopAddress,
    turnId: string,
    body: unknown,
  ): Promise<Error> {
    const { data } = ConversationSchema.safeParse(body);

    const row =
      data === undefined
        ? undefined
        : await this.conversations.find(data.conversationId);

    const runs =
      row?.ownerId === ownerId &&
      row.cli?.installationId === installationId &&
      row.cli.turn?.id === turnId;

    return httpError(runs ? 'TURN_NOT_ATTACHED' : 'TURN_CLOSED');
  }
}
