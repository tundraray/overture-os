import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  DesktopAddress,
  LocalActionAnswer,
  LocalActionRun,
  LocalActions,
} from '@overture-os/agents';
import { LOGGER, type LogFields, type Logger } from '@overture-os/common';
import {
  DesktopAvailabilitySchema,
  type ActionAvailability,
  type DesktopCommand,
} from '@overture-os/contracts';
import { z } from 'zod';
import { DesktopChannels, type CommandEnd } from './desktop-channels';

/** How long the question «which actions run now» waits for the computer. */
const AVAILABILITY_MS = 5000;
/** How long after the time of an action its answer may still come. */
const ANSWER_MARGIN_MS = 10_000;

const OFFLINE = { available: false, reason: 'desktop_offline' } as const;

const ProgramEndSchema = z.object({ exitCode: z.number().nullable() });
const FailedProgramSchema = z
  .string()
  .transform((text, context): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      context.addIssue('Not JSON');
      return z.NEVER;
    }
  })
  .pipe(ProgramEndSchema);

/** What the record of an ended command says; never a path, a text of a file or a line of a program. */
function endFields(end: CommandEnd): LogFields {
  switch (end.outcome) {
    case 'success':
      return { exitCode: ProgramEndSchema.safeParse(end.value).data?.exitCode };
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

  async available({
    address,
    projectId,
    actions,
  }: Parameters<LocalActions['available']>[0]): Promise<
    ReadonlyMap<string, ActionAvailability>
  > {
    const end = await this.exchange(
      address,
      {
        commandId: randomUUID(),
        kind: 'availability',
        timeoutMs: AVAILABILITY_MS,
        body: { actions: [...actions], projectId },
      },
      { waitMs: AVAILABILITY_MS },
    );
    if (end.outcome === 'refused') {
      const { reason, detail } = end;
      return new Map(
        actions.map((name) => [name, { available: false, reason, detail }]),
      );
    }
    const answers =
      end.outcome === 'success'
        ? DesktopAvailabilitySchema.safeParse(end.value).data
        : undefined;
    return new Map(actions.map((name) => [name, answers?.[name] ?? OFFLINE]));
  }

  async run({
    address,
    callId,
    action,
    args,
    projectId,
    threadId,
    timeoutMs,
    signal,
  }: LocalActionRun): Promise<LocalActionAnswer> {
    const end = await this.exchange(
      address,
      {
        commandId: randomUUID(),
        kind: 'action',
        timeoutMs,
        body: { callId, action, args, projectId, threadId },
      },
      { waitMs: timeoutMs + ANSWER_MARGIN_MS, signal },
    );
    return end.outcome === 'offline'
      ? { outcome: 'refused', reason: 'desktop_offline' }
      : end;
  }

  private async exchange(
    address: DesktopAddress,
    command: DesktopCommand,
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
      ...(command.kind === 'action' && {
        callId: command.body.callId,
        action: command.body.action,
        threadId: command.body.threadId,
      }),
      outcome: end.outcome,
      ...endFields(end),
      durationMs: Date.now() - startedAt,
    });
    return end;
  }
}
