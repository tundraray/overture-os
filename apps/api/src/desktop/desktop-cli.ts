import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';

import type {
  CliComputer,
  CliWords,
  DesktopAddress,
  WordsEnd,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  CliStopResultSchema,
  PreparedPlaceSchema,
  type CliStopResult,
  type DesktopCommand,
} from '@overture-os/contracts';

import { DesktopChannels, type CommandEnd } from './desktop-channels';

/** How long the computer may take to take words, the download of their files included. */
const DELIVERY_WAIT_MS = 60_000;

/** How long a user who stops a turn waits for the answer of his computer. */
const STOP_WAIT_MS = 5000;

type CliCommand = Extract<DesktopCommand, { kind: 'cli' }>;

/** The CLIs on the users' computers, over the channel of the desktop app that leads their conversations. */
@Injectable()
export class DesktopCli implements CliComputer {
  private readonly logger: Logger;

  constructor(
    private readonly channels: DesktopChannels,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'desktop.cli' });
  }

  async deliver(
    address: DesktopAddress,
    words: CliWords,
    signal: AbortSignal,
  ): Promise<WordsEnd> {
    const end = await this.exchange(
      address,
      { do: 'message', ...words },
      { waitMs: DELIVERY_WAIT_MS, signal },
    );

    if (end.outcome === 'success') return PreparedPlaceSchema.parse(end.value);

    return {
      status:
        end.outcome === 'refused' && end.reason === 'desktop_outdated'
          ? 'desktop_outdated'
          : 'desktop_offline',
    };
  }

  /** Stops the turn of the conversation; `offline` — the computer is not connected or gave no answer. */
  async stop(
    address: DesktopAddress,
    conversationId: string,
  ): Promise<CliStopResult | 'offline'> {
    const end = await this.exchange(
      address,
      { do: 'stop', conversationId },
      { waitMs: STOP_WAIT_MS },
    );

    return end.outcome === 'success'
      ? CliStopResultSchema.parse(end.value)
      : 'offline';
  }

  private async exchange(
    address: DesktopAddress,
    body: CliCommand['body'],
    wait: { readonly waitMs: number; readonly signal?: AbortSignal },
  ): Promise<CommandEnd> {
    const startedAt = Date.now();
    const commandId = randomUUID();

    const end = await this.channels.send(
      address,
      { commandId, kind: 'cli', timeoutMs: wait.waitMs, body },
      wait,
    );

    this.logger.info('desktop command ended', {
      ...address,
      commandId,
      kind: 'cli',
      do: body.do,
      conversationId:
        body.do === 'message'
          ? body.conversation.conversationId
          : body.conversationId,
      messageId: body.do === 'message' ? body.messageId : undefined,
      outcome: end.outcome,
      reason: end.outcome === 'refused' ? end.reason : undefined,
      durationMs: Date.now() - startedAt,
    });

    return end;
  }
}
