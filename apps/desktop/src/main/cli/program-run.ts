import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { Logger } from '@overture-os/common';
import type {
  CliActions,
  CliChoice,
  CliFailure,
  FileSummary,
} from '@overture-os/contracts';

import type { AskServer } from '../command-channel';

import { openActionServer, type CallAction } from './action-server';
import {
  CliError,
  type CliAdapter,
  type CliEnd,
  type CliMessage,
  type CliOutput,
  type CliRunning,
  type CliTurnRun,
  type FeedEvent,
} from './adapter';
import { findCli, type FoundCli } from './find-cli';
import {
  filesFolder,
  keepFolder,
  readPlace,
  readSession,
  saveSession,
  type Place,
  type SavedPlace,
} from './place';
import { runAction } from './run-action';

/** How long the program may take to stop itself; after that its processes are ended. */
const INTERRUPT_MS = 5000;

export const INTERRUPTED: CliEnd = { outcome: 'interrupted' };

/** A message for the program, whose files may not be on this computer yet. */
type RunMessage = { id: string; text: string; files: FileSummary[] };

function notFound(
  status: Exclude<FoundCli['status'], 'found'>,
  program: string,
): CliFailure {
  switch (status) {
    case 'missing':
      return { reason: 'program_missing', detail: program };
    case 'older':
      return { reason: 'cli_outdated' };
    case 'failed':
      return { reason: 'cli_failed' };
  }
}

/** One process of a CLI, from its start to the end of everything it has started. */
export function openProgramRun({
  conversationId,
  placeId,
  adapter,
  userId,
  send,
  messages,
  choice,
  prepare,
  readActions,
  add,
  write,
  ask,
  logger,
}: {
  conversationId: string;
  placeId: string;
  adapter: CliAdapter;
  userId: string;
  send: AskServer;
  /** What the program starts with; empty — it compacts the context. */
  messages: RunMessage[];
  choice: CliChoice;
  /** Finds the folder of the conversation and puts the files into its place. */
  prepare: (files: FileSummary[], signal: AbortSignal) => Promise<SavedPlace>;
  readActions: (signal: AbortSignal) => Promise<CliActions['actions']>;
  add: (event: FeedEvent) => void;
  write: CliTurnRun['write'];
  ask: CliTurnRun['ask'];
  logger: Logger;
}) {
  /** A message could not be given to the program, and that has stopped it. */
  let failure: CliEnd | undefined;
  const stopAsked = Promise.withResolvers<void>();
  /** Ends with a stop or with the program, and takes the downloads of a start and the actions of the plugins along. */
  const over = new AbortController();
  const acting = new Set<Promise<unknown>>();
  let stopProgram = async () => {};
  let finished = false;

  function stop(): void {
    if (over.signal.aborted) return;

    logger.info('cli program stopping');
    stopAsked.resolve();
    over.abort();
  }

  function emit(event: FeedEvent): void {
    if (!finished) add(event);
  }

  /** The ids of the program's calls in the history: the program may take its own id again for a later call. */
  const callIds = new Map<string, string>();
  const closedCalls = new Set<string>();

  function callIdOf(programId: string): string {
    const known = callIds.get(programId);
    if (known !== undefined) return known;

    const callId = randomUUID();
    callIds.set(programId, callId);
    logger.debug('cli call named', { callId, programCallId: programId });
    return callId;
  }

  function newCallIdOf(programId: string): string {
    if (closedCalls.delete(programId)) callIds.delete(programId);

    return callIdOf(programId);
  }

  function emitOutput(event: CliOutput): void {
    switch (event.kind) {
      case 'answer': {
        const { calls, parentCallId } = event;

        emit({
          ...event,
          calls: calls.map((call) => ({
            ...call,
            callId: newCallIdOf(call.callId),
          })),
          ...(parentCallId !== undefined && {
            parentCallId: callIdOf(parentCallId),
          }),
        });

        return;
      }
      case 'result':
        closedCalls.add(event.callId);
        emit({ ...event, callId: callIdOf(event.callId) });
        return;
      case 'compacted':
        emit(event);
    }
  }

  /** A failure with a reason the server knows; anything else stays in the log without its message. */
  function toEnd(error: unknown): CliEnd {
    if (error instanceof CliError) {
      return { outcome: 'failed', ...error.failure };
    }

    // The message may hold a path, a command line or a text of the program.
    const { name, code } = error as NodeJS.ErrnoException;
    logger.error('cli program broken', { errorName: name, code });
    return { outcome: 'failed', reason: 'cli_failed' };
  }

  function withPaths(message: RunMessage, names: Place['files']): CliMessage {
    const folder = filesFolder(userId, placeId);
    return {
      ...message,
      files: message.files.map((file) => {
        const name = names[file.id];
        if (name === undefined) {
          throw new CliError({
            reason: 'cli_failed',
            detail: `The file is not on this computer: ${file.name}`,
          });
        }

        return { ...file, path: join(folder, file.id, name) };
      }),
    };
  }

  async function openPlace(): Promise<Place> {
    const prepared = await prepare(
      messages.flatMap(({ files }) => files),
      over.signal,
    );

    if (prepared.status === 'file_not_saved') {
      throw new CliError({
        reason: 'cli_failed',
        detail: `${prepared.file} was not saved on this computer: ${prepared.reason}`,
      });
    }
    if (prepared.status !== 'ready') {
      throw new CliError({ reason: prepared.status });
    }

    return prepared.place;
  }

  async function startProgram(): Promise<CliRunning> {
    const { folder, files } = await openPlace();
    const found = await findCli(adapter.program, folder, logger);
    if (found.status !== 'found') {
      throw new CliError(notFound(found.status, adapter.program.name));
    }

    const withFiles = messages.map((message) => withPaths(message, files));
    const session = await readSession(userId, conversationId);
    const actions = await readActions(over.signal);
    stopProgram = found.cli.stop;
    if (over.signal.aborted) throw new CliError({ reason: 'cli_failed' });

    await keepFolder(userId, placeId);
    const compact = messages.length === 0;

    logger.info('cli program starting', {
      version: found.version,
      resumed: session !== undefined,
      compact,
      actions: actions.length,
    });

    /** Runs an action between its two events. */
    const callAction: CallAction = async (action, args, cancelled) => {
      const callId = randomUUID();
      const { name } = action;
      emit({ kind: 'action', callId, name, args, action: action.action });

      const running = runAction(
        action,
        args,
        {
          folder,
          signal: AbortSignal.any([cancelled, over.signal]),
          logger: logger.child({ callId, action: name }),
        },
        send,
      );

      acting.add(running);
      const result = await running;
      emit({ kind: 'result', callId, ...result });
      acting.delete(running);
      return result;
    };

    return adapter.start({
      ...found.cli.run,
      filesFolder: filesFolder(userId, placeId),
      session,
      saveSession: (changed) => saveSession(userId, conversationId, changed),
      ...choice,
      compact,
      messages: withFiles,
      actions,
      actionServer: () => openActionServer(actions, callAction),
      emit: emitOutput,
      write: (generationId, delta) => {
        if (!finished) write(generationId, delta);
      },
      ask: (request, withdrawn) =>
        ask({ ...request, callId: callIdOf(request.callId) }, withdrawn),
    });
  }

  const running = startProgram();
  // A program that starts after a stop gave up on it has nobody to tell of its end.
  running.then(({ end }) => end).catch(() => {});

  async function live(): Promise<CliEnd> {
    const startedAt = Date.now();
    let own: CliEnd;

    try {
      const program = await Promise.race([
        running,
        stopAsked.promise.then(() => INTERRUPTED),
      ]);

      if ('outcome' in program) {
        own = program;
      } else {
        logger.info('cli program started', {
          durationMs: Date.now() - startedAt,
        });

        const ended = program.end.catch(toEnd);

        void stopAsked.promise
          .then(() => program.interrupt())
          .catch((error: unknown) =>
            logger.info('cli not interrupted', {
              errorName: (error as Error).name,
            }),
          );

        own = await Promise.race([
          ended,
          stopAsked.promise.then(() =>
            delay(INTERRUPT_MS, INTERRUPTED, { ref: false }),
          ),
        ]);
      }
    } catch (error) {
      own = toEnd(error);
    }

    await stopProgram();
    over.abort();
    await Promise.all(acting);
    const end = failure ?? own;
    finished = true;

    logger.info('cli program ended', {
      outcome: end.outcome,
      ...('reason' in end && { reason: end.reason }),
      durationMs: Date.now() - startedAt,
    });

    return end;
  }

  return {
    /** Settles when no process of the program is left. */
    ended: live(),
    stop,
    /** Gives the program one more message; `ended` — it has not got it. */
    async send(message: RunMessage): Promise<'taken' | 'ended'> {
      const program = await running.catch(() => undefined);
      if (program === undefined || over.signal.aborted) return 'ended';

      try {
        // The place may have got files since the program started.
        const names = (await readPlace(userId, placeId))?.files ?? {};
        const answer = await program.send(withPaths(message, names));
        logger.info('cli message given', { messageId: message.id, answer });
        return answer;
      } catch (error) {
        failure = toEnd(error);
        stop();
        return 'ended';
      }
    },
  };
}

export type ProgramRun = ReturnType<typeof openProgramRun>;
