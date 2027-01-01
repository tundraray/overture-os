import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';

import {
  FailedProgramSchema,
  type DesktopAddress,
  type LocalActionAnswer,
  type LocalActionRun,
  type LocalActions,
} from '@overture-os/agents';
import { LOGGER, type LogFields, type Logger } from '@overture-os/common';
import {
  PROJECT_FOLDER_ACTIONS,
  type DesktopCommand,
} from '@overture-os/contracts';

import { DesktopChannels, type CommandEnd } from './desktop-channels';

/** How long after the time of an action its answer may still come. */
const ANSWER_MARGIN_MS = 10_000;

/** What the record of an ended command says; never a path, a text of a file or a line of a program. */
function endFields(end: CommandEnd): LogFields {
  switch (end.outcome) {
    case 'success':
      return {
        exitCode: PROJECT_FOLDER_ACTIONS.run_program.value.safeParse(end.value)
          .data?.exitCode,
      };
    case 'tool_error':
      return {
        timedOut: end.timedOut ?? false,
        exitCode: FailedProgramSchema.safeParse(end.text).data?.exitCode,
      };
    case 'refused':
      return { reason: end.reason, detail: end.detail };
    default:
      return {};
  }
}

/** The actions of the shipped plugins on the user's computer, over the channel of the desktop app. */
@Injectable()
export class DesktopActions implements LocalActions {
  private readonly logger: Logger;

  constructor(
    private readonly channels: DesktopChannels,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'desktop.actions' });
  }

  async run({
    address,
    callId,
    action,
    args,
    threadId,
    timeoutMs,
    signal,
    ...folder
  }: LocalActionRun): Promise<LocalActionAnswer> {
    const end = await this.exchange(
      address,
      {
        commandId: randomUUID(),
        kind: 'action',
        timeoutMs,
        body: { callId, action, args, threadId, ...folder },
      },
      { waitMs: timeoutMs + ANSWER_MARGIN_MS, signal },
    );

    return end.outcome === 'offline'
      ? { outcome: 'refused', reason: 'desktop_offline' }
      : end;
  }

  private async exchange(
    address: DesktopAddress,
    command: Extract<DesktopCommand, { kind: 'action' }>,
    wait: { waitMs: number; signal?: AbortSignal },
  ): Promise<CommandEnd> {
    const startedAt = Date.now();
    const { commandId, kind, body } = command;
    const end = await this.channels.send(address, command, wait);

    this.logger.info('desktop command ended', {
      ...address,
      commandId,
      kind,
      projectId: body.projectId,
      placeId: body.placeId,
      callId: body.callId,
      action: body.action,
      threadId: body.threadId,
      outcome: end.outcome,
      ...endFields(end),
      durationMs: Date.now() - startedAt,
    });

    return end;
  }
}
