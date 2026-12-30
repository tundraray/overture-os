import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Logger } from '@overture-os/common';
import type {
  CliFailure,
  CliTurn,
  CliTurnResult,
} from '@overture-os/contracts';
import type { AskServer } from '../command-channel';
import { folderState } from '../project-folder/folder-path';
import { openActionServer } from './action-server';
import {
  CliError,
  type CliAdapter,
  type CliEnd,
  type CliMessage,
  type CliRunning,
} from './adapter';
import { findCli, type FoundCli } from './find-cli';
import {
  filesFolder,
  keepFolder,
  readPlace,
  readSession,
  saveSession,
} from './place';
import { openTurnFeed } from './turn-feed';

/** How long a stop waits for a program that is still starting: one stopped earlier may leave its command alive. */
const START_MS = 10_000;
const DELIVERY_MS = 5000;

const INTERRUPTED: CliEnd = { outcome: 'interrupted' };

export type Employee = { userId: string; send: AskServer };
export type StartingTurn = CliTurn & Required<Pick<CliTurn, 'start'>>;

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

/** The value of `work`, or an interrupted end when it is not there `ms` after `from`. */
const within = <T>(work: Promise<T>, from: Promise<void>, ms: number) =>
  Promise.race([work, from.then(() => delay(ms, INTERRUPTED, { ref: false }))]);

/** A stop asked for by the app takes the place of what the program says, unless it had finished its work. */
function finalEnd(own: CliEnd, asked: CliEnd | undefined): CliEnd {
  if (!asked || (own.outcome === 'completed' && asked.outcome !== 'failed'))
    return own;
  return {
    ...asked,
    ...(own.costUsd !== undefined && { costUsd: own.costUsd }),
  };
}

/**
 * A turn of a CLI on this computer. It lives by itself: the commands of the server only attach to it, and neither a lost
 * channel nor a restarted server ends the program.
 */
export function openTurn({
  command,
  adapter,
  employee: { userId, send },
  previous,
  logger,
}: {
  command: StartingTurn;
  adapter: CliAdapter;
  employee: Employee;
  /** Ends when the processes of the conversation's turn before this one have ended. */
  previous: Promise<void>;
  logger: Logger;
}) {
  const { turnId, conversationId, placeId, start } = command;
  /** The first reason to stop stays. */
  const stopping: { end?: CliEnd } = {};
  const stopAsked = Promise.withResolvers<void>();
  /** The messages the program has or is about to get. */
  const given = new Set(command.messages.map(({ id }) => id));
  const refused = Promise.withResolvers<CliFailure>();
  let stopProgram = async () => {};
  let finished = false;

  function stop(end: CliEnd): void {
    if (finished || stopping.end) return;
    stopping.end = end;
    logger.info('cli turn stopping', { outcome: end.outcome });
    stopAsked.resolve();
  }

  const feed = openTurnFeed({
    turnId,
    conversationId,
    send,
    logger,
    onLost: () => stop(INTERRUPTED),
  });

  /** The reason of a failure the server knows; anything else stays in the log without its message. */
  function toFailure(error: unknown): CliFailure {
    if (error instanceof CliError) return error.failure;
    // The message may hold a path, a command line or a text of the program.
    const { name, code } = error as NodeJS.ErrnoException;
    logger.error('cli turn broken', { errorName: name, code });
    return { reason: 'cli_failed' };
  }
  const toEnd = (error: unknown): CliEnd => ({
    outcome: 'failed',
    ...toFailure(error),
  });

  async function withPaths(
    messages: CliTurn['messages'],
  ): Promise<CliMessage[]> {
    const names = (await readPlace(userId, placeId))?.files ?? {};
    const folder = filesFolder(userId, placeId);
    return messages.map((message) => ({
      ...message,
      files: message.files.map((file) => {
        const name = names[file.id];
        if (name === undefined)
          throw new CliError({
            reason: 'cli_failed',
            detail: `The file is not on this computer: ${file.name}`,
          });
        return { ...file, path: join(folder, file.id, name) };
      }),
    }));
  }

  async function startProgram(): Promise<CliRunning> {
    await previous;
    const place = await readPlace(userId, placeId);
    if (!place) throw new CliError({ reason: 'folder_not_chosen' });
    const { folder } = place;
    if ((await folderState(folder)) !== 'ready')
      throw new CliError({ reason: 'folder_unavailable' });
    const found = await findCli(adapter.program, folder, logger);
    if (found.status !== 'found')
      throw new CliError(notFound(found.status, adapter.program.name));
    const messages = await withPaths(command.messages);
    const session = await readSession(userId, conversationId);
    stopProgram = found.cli.stop;
    if (stopping.end) throw new CliError({ reason: 'cli_failed' });
    await keepFolder(userId, placeId, place);
    logger.info('cli turn starting', {
      version: found.version,
      resumed: session !== undefined,
      compact: start.compact,
      actions: start.actions.length,
    });
    return adapter.start({
      ...found.cli.run,
      filesFolder: filesFolder(userId, placeId),
      session,
      saveSession: (changed) => saveSession(userId, conversationId, changed),
      ...start,
      messages,
      actionServer: () => openActionServer(start.actions, feed.ask),
      emit: feed.emit,
      write: feed.write,
      ask: feed.ask,
    });
  }

  const running = startProgram();
  // A program that starts after a stop gave up on it has nobody to tell of its end.
  running.then(({ end }) => end).catch(() => {});

  /** From the start to the end of the last process. */
  async function live(): Promise<void> {
    const startedAt = Date.now();
    let own: CliEnd;
    try {
      const program = await within(running, stopAsked.promise, START_MS);
      if ('outcome' in program) own = program;
      else {
        logger.info('cli turn started', { durationMs: Date.now() - startedAt });
        const ended = program.end.catch(toEnd);
        void stopAsked.promise
          .then(() => program.interrupt())
          .catch((error: unknown) =>
            logger.info('cli not interrupted', {
              errorName: (error as Error).name,
            }),
          );
        await Promise.race([ended, stopAsked.promise]);
        own = await within(ended, stopAsked.promise, adapter.interruptMs);
      }
    } catch (error) {
      const failure = toFailure(error);
      if (!stopping.end && feed.isAttached()) {
        logger.info('cli turn refused', { reason: failure.reason });
        await stopProgram();
        finished = true;
        refused.resolve(failure);
        feed.giveUp();
        return;
      }
      own = { outcome: 'failed', ...failure };
    }
    await stopProgram();
    const end = finalEnd(own, stopping.end);
    finished = true;
    feed.end(end);
    logger.info('cli turn ended', {
      outcome: end.outcome,
      ...('reason' in end && { reason: end.reason }),
      durationMs: Date.now() - startedAt,
    });
  }

  let giving = Promise.resolve();
  /** Gives the program the messages it has not got yet, one after another. */
  function give(messages: CliTurn['messages']): Promise<void> {
    const fresh = messages.filter(({ id }) => !given.has(id));
    for (const { id } of fresh) given.add(id);
    giving = giving.then(async () => {
      try {
        // A turn that did not start tells its own reason.
        const program = await running.catch(() => undefined);
        for (const message of await withPaths(fresh)) {
          const taken =
            program !== undefined &&
            !finished &&
            !stopping.end &&
            (await program.send(message)) === 'taken';
          if (!taken) given.delete(message.id);
          logger.info('cli message given', { messageId: message.id, taken });
        }
      } catch (error) {
        for (const { id } of fresh) given.delete(id);
        stop(toEnd(error));
      }
    });
    return giving;
  }

  const released = live();

  return {
    /** Settles when no process of the turn is left. */
    released,
    /** Settles when the server needs nothing more of the turn. */
    over: feed.over,
    poke: feed.poke,
    answer: feed.answer,
    /** Serves one `cli_turn` command until the turn is over; an aborted `signal` only detaches it. */
    async attach(
      { messages, stop: asked }: CliTurn,
      signal: AbortSignal,
    ): Promise<CliTurnResult> {
      signal.throwIfAborted();
      const detach = feed.attach();
      const gone = Promise.withResolvers<never>();
      const leave = () => gone.reject(signal.reason);
      signal.addEventListener('abort', leave);
      try {
        if (asked) stop(INTERRUPTED);
        const passed = give(messages);
        const end = await Promise.race([
          gone.promise,
          refused.promise,
          feed.over,
        ]);
        if (typeof end === 'object') return { status: 'refused', ...end };
        if (end === 'lost') return { status: 'turn_unknown' };
        await passed;
        const messageIds = messages
          .filter(({ id }) => !given.has(id))
          .map(({ id }) => id);
        return messageIds.length > 0
          ? { status: 'turn_ended', messageIds }
          : { status: 'ended' };
      } finally {
        signal.removeEventListener('abort', leave);
        detach();
      }
    },
    /** Ends the program because the app closes or the employee signs out, and tells the server while it can. */
    async close(): Promise<void> {
      stop({ outcome: 'interrupted', reason: 'desktop_closed' });
      await released;
      feed.poke();
      await Promise.race([
        feed.over,
        delay(DELIVERY_MS, undefined, { ref: false }),
      ]);
      feed.giveUp();
    },
    /** Ends the program and tells nobody: the session of the employee is over. */
    drop(): void {
      stop(INTERRUPTED);
      feed.giveUp();
    },
  };
}
export type Turn = ReturnType<typeof openTurn>;
