import { setTimeout as delay } from 'node:timers/promises';

import { requestBody } from '@overture-os/client';
import type { LogFields, Logger } from '@overture-os/common';
import {
  DesktopCommandSchema,
  type DesktopCommand,
  type DesktopCommandResult,
  type DesktopCommandsQuery,
  type DesktopEvent,
} from '@overture-os/contracts';

import { commandEvents } from './command-events';

const COMMANDS = '/api/desktop/commands';
/** The status of an answer nobody waits for. */
const CLOSED_COMMAND = 404;
const RECONNECT_MS = 2000;
/** The server sends something every 20 seconds: a stream silent for longer than this is lost. */
const SILENCE_MS = 45_000;

/** Sends a request to the company's server in the employee's session. */
export type AskServer = (
  path: string,
  init: RequestInit & { signal: AbortSignal },
) => Promise<Response>;

/** What every command works with. */
export type CommandRun = {
  /** The time the command ends at, in milliseconds since 1970. */
  deadline: number;
  /** Nobody waits for the command any more: it stops and rejects. */
  signal: AbortSignal;
  /** Carries the ids of the command. */
  logger: Logger;
};

type RunCommand = (
  command: DesktopCommand,
  run: CommandRun,
) => Promise<DesktopCommandResult>;

/** Ids and kinds alone: a path, a text of a file and a line of a program never reach the log. */
function commandFields({ kind, body }: DesktopCommand): LogFields {
  switch (kind) {
    case 'action':
      return {
        projectId: body.projectId,
        callId: body.callId,
        action: body.action,
        threadId: body.threadId,
      };
    case 'cli':
      return body.do === 'message'
        ? {
            do: body.do,
            conversationId: body.conversation.conversationId,
            messageId: body.messageId,
            executor: body.conversation.executor,
          }
        : { do: body.do, conversationId: body.conversationId };
  }
}

/** One open stream: runs its commands until it ends, then stops the ones still running. Always rejects. */
async function serveStream({
  runId,
  send,
  runCommand,
  logger,
  signal,
  onReady,
}: {
  runId: string;
  send: AskServer;
  runCommand: RunCommand;
  logger: Logger;
  signal: AbortSignal;
  onReady: () => void;
}): Promise<never> {
  const closing = new AbortController();
  const closed = AbortSignal.any([signal, closing.signal]);
  const running = new Map<string, AbortController>();
  let silence: NodeJS.Timeout | undefined;

  const heard = () => {
    clearTimeout(silence);

    silence = setTimeout(
      () => closing.abort(new Error('The command stream is silent')),
      SILENCE_MS,
    );
  };

  const answer = (commandId: string, result: DesktopCommandResult) =>
    send(`${COMMANDS}/${commandId}/result`, {
      method: 'POST',
      signal: closed,
      ...requestBody(result),
    });

  async function deliver(commandId: string, result: DesktopCommandResult) {
    let { status } = await answer(commandId, result);
    if (status >= 400 && status < 500 && status !== CLOSED_COMMAND) {
      ({ status } = await answer(commandId, {
        outcome: 'tool_error',
        text:
          status === 413
            ? 'The result is too large.'
            : 'The server did not take the result.',
      }));
    }
    if (status >= 400 && status !== CLOSED_COMMAND) {
      throw new Error(`The answer to a command got ${status}`);
    }
  }

  async function perform({
    commandId,
    kind,
    timeoutMs,
    body,
  }: Extract<DesktopEvent, { type: 'command' }>['data']) {
    const start = Date.now();
    const stop = new AbortController();
    running.set(commandId, stop);

    const command = DesktopCommandSchema.safeParse({
      commandId,
      kind,
      timeoutMs,
      body,
    }).data;

    const log = logger.child({
      commandId,
      kind,
      ...(command && commandFields(command)),
    });

    const stopped = AbortSignal.any([closed, stop.signal]);
    let result: DesktopCommandResult;

    try {
      result = command
        ? await runCommand(command, {
            deadline: start + timeoutMs,
            signal: stopped,
            logger: log,
          })
        : { outcome: 'refused', reason: 'desktop_outdated' };
    } catch (error) {
      if (!stopped.aborted) log.error('desktop command failed', { error });

      result = {
        outcome: 'tool_error',
        text: 'The desktop app could not do this.',
      };
    } finally {
      running.delete(commandId);
    }

    const durationMs = Date.now() - start;
    if (stopped.aborted) {
      log.info('desktop command stopped', { durationMs });
      return;
    }

    log.info('desktop command complete', {
      outcome: result.outcome,
      ...(result.outcome === 'refused' && {
        reason: result.reason,
        detail: result.detail,
      }),
      durationMs,
    });

    // An answer that did not reach the server ends the stream, so that the server stops waiting for it.
    await deliver(commandId, result).catch((error: unknown) =>
      closing.abort(error),
    );
  }

  try {
    heard();
    const query: DesktopCommandsQuery = { runId };

    const response = await send(`${COMMANDS}?${new URLSearchParams(query)}`, {
      method: 'GET',
      signal: closed,
    });

    if (!response.ok || !response.body) {
      throw new Error(`The command stream got ${response.status}`);
    }

    for await (const event of commandEvents(response.body)) {
      heard();

      if (event.type === 'ready') {
        onReady();
      } else if (event.type === 'command') {
        void perform(event.data);
      } else if (event.type === 'stop') {
        running.get(event.data.commandId)?.abort();
      }
    }

    throw new Error('The command stream ended');
  } finally {
    clearTimeout(silence);
    closing.abort();
  }
}

/**
 * Takes the server's commands until `signal` ends. A lost stream is opened again, and nothing of the one before it
 * goes on or runs twice.
 */
export async function receiveCommands({
  signal,
  onOpen,
  ...channel
}: {
  /** Names what this run of the app has not sent yet. */
  runId: string;
  send: AskServer;
  runCommand: RunCommand;
  logger: Logger;
  signal: AbortSignal;
  /** The server hears this app again, for the first time or after a loss. */
  onOpen: () => void;
}): Promise<void> {
  const { logger } = channel;
  let lastReason: string | undefined;

  const onReady = () => {
    lastReason = undefined;
    logger.info('command channel opened');
    onOpen();
  };

  while (!signal.aborted) {
    try {
      await serveStream({ ...channel, signal, onReady });
    } catch (error) {
      // Attempts repeat every two seconds; only a new reason is worth a record.
      const reason = String(error);
      if (signal.aborted) {
        logger.info('command channel closed');
      } else if (reason !== lastReason) {
        logger.info('command channel lost', { error });
      }

      lastReason = reason;
    }

    // It rejects only when `signal` ends, which the loop itself checks.
    await delay(RECONNECT_MS, undefined, { signal }).catch(() => {});
  }
}
