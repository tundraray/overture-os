import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import type { Logger } from '@overture-os/common';
import type {
  CliChange,
  CliChoice,
  CliConversation,
  CliDecision,
  CliLedState,
  CliSnapshot,
  CliStopResult,
  DesktopCommand,
  FileSummary,
  PreparedPlace,
  CliMessage as WindowMessage,
} from '@overture-os/contracts';

import type { AskServer } from '../command-channel';

import { createActionReader } from './action-set';
import type { CliAdapter, CliEnd, CliTurnRun, FeedEvent } from './adapter';
import { openCards } from './cards';
import { openConversationFeed, type FeedAnswer } from './conversation-feed';
import { preparePlace } from './place';
import { INTERRUPTED, openProgramRun, type ProgramRun } from './program-run';

/** How long the closing app waits for the server to take the last events. */
const DELIVERY_MS = 5000;

type Waiting = CliLedState['queue'][number];

/** A message of the feed the program has not got. */
type Unread = {
  id: string;
  text: string;
  files: FileSummary[];
  byAgent: boolean;
  /** The program gets words of the server only after the server has accepted the event about them. */
  accepted: boolean;
};

type Turn = {
  /** Absent — the program has ended, and a message that it has not got waits for the server. */
  run?: ProgramRun;
  compact: boolean;
  /** How the turn is to end, once somebody has stopped it. */
  stopping?: CliEnd;
  /** The server has stopped the turn and waits to hear that it is over here. */
  serverWaits: boolean;
  over: PromiseWithResolvers<void>;
};

/** Words of the server for the program. */
export type ServerWords = Extract<
  Extract<DesktopCommand, { kind: 'cli' }>['body'],
  { do: 'message' }
>;

/**
 * A conversation with a CLI as this computer leads it: its queue, its turn, its cards and its model. It lives while the
 * same employee works in the app; neither a lost connection nor an ended session touches it.
 */
export function openConversation({
  conversation,
  adapter,
  userId,
  runId,
  send,
  tell,
  onClosed,
  logger,
}: {
  conversation: CliConversation;
  adapter: CliAdapter;
  userId: string;
  runId: string;
  send: AskServer;
  tell: (change: CliChange) => void;
  /** The server no longer has the conversation. */
  onClosed: () => void;
  logger: Logger;
}) {
  const { conversationId, placeId, projectId, model, effort } = conversation;
  let choice: CliChoice = { model, effort };
  let { firstPending } = conversation;
  let turn: Turn | undefined;
  const queue: Waiting[] = [];
  let held: Waiting[] = [];
  let unread: Unread[] = [];
  /** No program starts any more: the employee leaves, or the server takes nothing more of the conversation. */
  let isOver = false;
  /** What the program is given and how it ends, one after another. */
  let steps = Promise.resolve();

  /** What became of the words the server has given, by the ids of their messages: a command may come twice. */
  const words = new Map<
    string,
    PromiseWithResolvers<PreparedPlace | 'refused'>
  >();

  const readActions = createActionReader(conversationId, send, logger);

  const feed = openConversationFeed({
    conversationId,
    runId,
    seq: conversation.lastSeq,
    send,
    isWorking: () => turn !== undefined,
    tell,
    onAnswer,
    onOver: (reason) => {
      if (reason === 'closed') {
        onClosed();
        return;
      }

      isOver = true;
      refuseWords();
      stop({ outcome: 'failed', reason: 'cli_failed' });
    },
    logger,
  });

  const cards = openCards({ add: feed.add, onChange: advance, logger });

  const state = (): CliLedState => ({
    turn: turn
      ? {
          status: turn.stopping ? 'stopping' : 'working',
          compact: turn.compact,
        }
      : { status: 'idle' },
    choice,
    cards: cards.shown(),
    queue,
    held,
  });

  const tellState = () =>
    tell({ kind: 'state', conversationId, state: state() });

  const prepare = (files: FileSummary[], signal: AbortSignal) =>
    preparePlace(
      { placeId, source: projectId === null ? null : { projectId }, files },
      { userId, send, signal, logger },
    );

  /** Adds an event of the program. */
  function add(event: FeedEvent): void {
    if (event.kind === 'answer') cards.noteCalls(event.calls);

    feed.add(event);
  }

  /** The cards of the turns before go when a new turn begins, once the server has them. */
  function forgetCards(): void {
    if (!turn && feed.isSent()) cards.forget();
  }

  /** Starts the program with the messages; without them it compacts the context. */
  function start(messages: Unread[]): void {
    forgetCards();

    turn ??= {
      compact: false,
      serverWaits: false,
      over: Promise.withResolvers(),
    };

    const current = turn;
    current.compact = messages.length === 0;
    /** An agent has started the program: there is nobody to ask for a permission. */
    const byAgent = !current.compact && messages.every((one) => one.byAgent);

    const ask: CliTurnRun['ask'] = async (asked, withdrawn) => {
      if (current.stopping) throw new Error('The turn is being stopped');
      if (byAgent && asked.kind === 'permission') {
        logger.info('cli permission refused in a turn of an agent');
        return { kind: 'deny' };
      }

      return cards.ask(asked, withdrawn);
    };

    feed.add({ kind: 'start', ...choice, compact: current.compact });

    const run = openProgramRun({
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
      write: (generationId, delta) => feed.write(generationId, delta),
      ask,
      logger,
    });

    current.run = run;

    void run.ended.then((end) => {
      steps = steps.then(() => finish(current, end));
    });
  }

  /** The program has ended. After its answer it starts again with what it has not got, within the same turn. */
  function finish(ended: Turn, end: CliEnd): void {
    const { stopping } = ended;
    const isCompleted = end.outcome === 'completed';
    ended.run = undefined;

    if (isCompleted && !stopping) {
      cards.withdrawAll();
      give();
      return;
    }

    // A stop that comes too late changes nothing, unless it has kept a message from the program.
    const isLate = isCompleted && unread.length === 0;
    endTurn(ended, stopping && !isLate ? stopping : end);
  }

  function endTurn(ended: Turn, end: CliEnd): void {
    ended.stopping = end;
    cards.withdrawAll();
    feed.add({ kind: 'end', ...end });
    logger.info('cli turn ended', { outcome: end.outcome });
    unread = [];
    turn = undefined;
    if (ended.serverWaits) feed.confirmStop();

    ended.over.resolve();
    advance();
  }

  /** Gives the program what it may have now: a card that waits for the user holds the messages back. */
  function give(): void {
    if (isOver || turn?.stopping || cards.isWaiting()) return;
    if (turn?.run) {
      steps = steps.then(giveRunning);
      return;
    }

    const ready = unread.filter(({ accepted }) => accepted);
    if (ready.length > 0) {
      unread = unread.filter(({ accepted }) => !accepted);
      start(ready);
    } else if (turn && unread.length === 0) {
      endTurn(turn, { outcome: 'completed' });
    }
  }

  /** Gives the program at work the messages one after another. */
  async function giveRunning(): Promise<void> {
    while (turn?.run && !turn.stopping && !cards.isWaiting()) {
      const next = unread.find(({ accepted }) => accepted);
      if (!next || (await turn.run.send(next)) === 'ended') return;

      unread = unread.filter(({ id }) => id !== next.id);
    }
  }

  /** Lets the queue go when nothing holds it back, and tells the window what has become of the conversation. */
  function advance(): void {
    if (!isOver && !firstPending && !turn?.stopping && !cards.isWaiting()) {
      for (const { messageId, text, files } of queue.splice(0)) {
        forgetCards();
        feed.add({ kind: 'message', text, files });

        unread.push({
          id: messageId,
          text,
          files,
          byAgent: false,
          accepted: true,
        });
      }
    }

    give();
    tellState();
  }

  function enqueue(message: Waiting): void {
    queue.push(message);
    advance();
  }

  /** Refuses a command of the user that would start a program. */
  function assertStarts(): void {
    if (isOver) {
      throw new Error('The server takes nothing of this conversation');
    }
  }

  /** Ends the turn as `end` tells; what the queue holds waits for the user. */
  function stop(end: CliEnd): CliStopResult {
    if (!turn) return 'idle';
    if (turn.stopping) return 'stopping';

    turn.stopping = end;
    held.push(...queue.splice(0));
    cards.withdrawAll();

    if (turn.run) {
      turn.run.stop();
      tellState();
    } else {
      endTurn(turn, end);
    }

    return 'stopping';
  }

  function onAnswer({ accepted, refused, stop: isStopped }: FeedAnswer): void {
    for (const id of accepted) words.get(id)?.resolve({ status: 'ready' });

    if (refused !== undefined) words.get(refused)?.resolve('refused');

    unread = unread
      .filter(({ id }) => id !== refused)
      .map((message) =>
        accepted.includes(message.id)
          ? { ...message, accepted: true }
          : message,
      );

    if (isStopped) {
      stop(INTERRUPTED);

      if (turn) {
        turn.serverWaits = true;
      } else {
        // Words accepted together with the stop belong to the stopped turn.
        unread = unread.filter((message) => !message.accepted);
        feed.confirmStop();
      }
    }

    const isFirstSettled =
      refused === conversationId || accepted.includes(conversationId);

    if (isFirstSettled) firstPending = false;
    if (accepted.length > 0 || refused !== undefined) advance();
  }

  /** The server will not answer about the words it has given. */
  function refuseWords(): void {
    for (const settled of words.values()) settled.resolve('refused');
  }

  function dispose(): void {
    feed.dispose();
    refuseWords();
  }

  /** No program starts any more, and the one at work ends. Settles when it has. */
  async function leave(end: CliEnd): Promise<void> {
    isOver = true;
    const over = turn?.over.promise;
    stop(end);
    await over;
  }

  return {
    /** What somebody has just read of the conversation. */
    learn(read: CliConversation): void {
      feed.learnSeq(read.lastSeq);
      if (!firstPending || read.firstPending) return;

      firstPending = false;
      advance();
    },
    snapshot: (): CliSnapshot => ({ ...feed.snapshot(), state: state() }),
    connect: () => feed.connect(),
    write({ text, files, choice: chosen }: WindowMessage): void {
      assertStarts();
      if (chosen) choice = chosen;

      enqueue({
        messageId: randomUUID(),
        text,
        files,
        createdAt: new Date().toISOString(),
      });
    },
    /**
     * Puts words of the server into the feed once their folder and files are here, and answers when the server has
     * accepted them. A repeated command gets the same answer.
     */
    async take(
      { messageId, text, files, byAgent }: ServerWords,
      signal: AbortSignal,
    ): Promise<PreparedPlace | 'refused'> {
      const known = words.get(messageId);
      if (known) return known.promise;
      if (isOver) return 'refused';

      const settled = Promise.withResolvers<PreparedPlace | 'refused'>();
      words.set(messageId, settled);

      try {
        const prepared = await prepare(files, signal);

        if (prepared.status === 'ready') {
          // Words that come during a stop are for the next turn.
          while (turn?.stopping) await turn.over.promise;

          unread.push({ id: messageId, text, files, byAgent, accepted: false });
          feed.add({ kind: 'message', messageId });
        } else {
          // The next command may find the folder or the files.
          words.delete(messageId);
          settled.resolve(prepared);
        }
      } catch (error) {
        words.delete(messageId);
        settled.reject(error);
      }

      return settled.promise;
    },
    stop: () => stop(INTERRUPTED),
    compact(): void {
      assertStarts();

      if (turn || firstPending) {
        logger.info('cli compaction refused', { firstPending });
        return;
      }

      start([]);
      tellState();
    },
    decide: (requestId: string, answer: CliDecision) =>
      cards.decide(requestId, answer),
    choose(chosen: CliChoice): void {
      choice = chosen;
      tellState();
    },
    sendHeld(messageId: string): void {
      assertStarts();
      const message = held.find((one) => one.messageId === messageId);
      if (!message) return;

      held = held.filter((one) => one !== message);
      enqueue(message);
    },
    deleteHeld(messageId: string): void {
      held = held.filter((one) => one.messageId !== messageId);
      tellState();
    },
    /** Ends the program because the app closes or the employee signs out, and tells the server while it can. */
    async close(): Promise<void> {
      await leave({ outcome: 'interrupted', reason: 'desktop_closed' });

      await Promise.race([
        feed.delivered(),
        delay(DELIVERY_MS, undefined, { ref: false }),
      ]);

      dispose();
    },
    /** Ends the program and tells nobody. */
    async drop(): Promise<void> {
      dispose();
      await leave(INTERRUPTED);
    },
  };
}

export type Conversation = ReturnType<typeof openConversation>;
