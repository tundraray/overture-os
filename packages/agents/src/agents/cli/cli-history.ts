import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  CliInterruptionSchema,
  closedCliCalls,
  HistoryEventSchema,
  type CliEntry,
  type CliEvent,
  type CliEvents,
  type CliEventsResponse,
  type CliLiveText,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  Db,
  isCliTurnRunning,
  MessagesRepository,
  NOW_MS,
  RuntimeInboxRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';
import {
  Inbox,
  isFinished,
  TaskControl,
  withTxRetry,
  type TaskEndHookInput,
} from '@overture-os/runtime';

import type { OnTextDelta } from '../../model';
import type { DesktopAddress } from '../../plugin-actions';
import {
  agentOwner,
  ConversationNews,
  History,
  revivedInputOf,
  Sessions,
  signalChange,
  stopEvent,
  stoppedTogether,
  type HistoryEntry,
  type NewHistoryEntry,
} from '../../session';
import { AGENTS_LOGGER, ON_TEXT_DELTA } from '../../shared';
import { signalAttention, wordsEntry } from '../base';

import { CliCards } from './cli-cards';
import { lastAnswer, type LedConversation } from './cli-conversation';
import { foldEvents, type TurnEnd } from './cli-events';
import { CliRecords, openCliCalls } from './cli-records';
import {
  assignmentEndOf,
  LOST_ASSIGNMENT,
  turnChange,
  type AssignmentEnd,
} from './turn-change';

/**
 * Why a batch was not taken: `closed` — the conversation is deleted, another user's, of another computer or with a
 * model; `gap` — an event is missing.
 */
export type CliEventsRefusal = 'closed' | 'gap';

/** The events the server takes, with the entries of its own words among them. */
interface TakenEvents {
  readonly events: readonly CliEvent[];
  readonly words: ReadonlyMap<string, NewHistoryEntry>;
  /** The words the server had closed before their event came; nothing is taken from it on. */
  readonly refused?: string;
}

/** The mark of a turn no run of the app leads any more. */
const turnLost = (at: string): CliEntry => ({
  kind: 'event',
  createdAt: at,
  content: {
    event: HistoryEventSchema.enum.interrupted,
    reason: CliInterruptionSchema.enum.turn_lost,
    model: null,
  },
});

/**
 * The history of a conversation with a CLI, as the user's computer tells it: takes the events of the desktop app, each
 * once and in order, and closes the turns no run of the app leads any more. Every write holds the task's row first, so
 * the events, the step that gives up a message and the end of the task go one after the other.
 */
@Injectable()
export class CliHistory {
  private readonly logger: Logger;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(TaskControl)
    private readonly tasks: Pick<TaskControl, 'hold' | 'get'>,
    @Inject(Sessions) private readonly sessions: Pick<Sessions, 'get'>,
    @Inject(History)
    private readonly history: Pick<History, 'after' | 'append'>,
    @Inject(MessagesRepository)
    private readonly messageRows: Pick<MessagesRepository, 'lastSeq'>,
    @Inject(ConversationsRepository)
    private readonly conversationRows: Pick<
      ConversationsRepository,
      'update' | 'updateRoot' | 'lostCliTurns'
    >,
    @Inject(RuntimeInboxRepository)
    private readonly inboxRows: Pick<
      RuntimeInboxRepository,
      'listPending' | 'markDelivered'
    >,
    @Inject(Inbox) private readonly inbox: Pick<Inbox, 'enqueue'>,
    @Inject(CliRecords) private readonly records: CliRecords,
    @Inject(CliCards) private readonly cards: CliCards,
    @Inject(RuntimeTasksRepository)
    private readonly signals: Pick<RuntimeTasksRepository, 'notify'>,
    @Inject(ConversationNews)
    private readonly news: Pick<ConversationNews, 'answered' | 'failed'>,
    @Inject(ON_TEXT_DELTA) private readonly onTextDelta: OnTextDelta,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.cli-history' });
  }

  /** Takes a batch of events in one transaction; the text the CLI is writing goes on to the readers unwritten. */
  async accept(
    address: DesktopAddress,
    conversationId: string,
    batch: CliEvents,
  ): Promise<CliEventsResponse | CliEventsRefusal> {
    const startedAt = Date.now();

    const taken = await this.writing(address, conversationId, (conversation) =>
      this.take(conversation, batch),
    );

    const fields = {
      ...address,
      agentId: conversationId,
      runId: batch.runId,
      kinds: batch.events.map(({ kind }) => kind),
      durationMs: Date.now() - startedAt,
    };

    if (taken === undefined || taken === 'gap') {
      const reason = taken ?? 'closed';
      this.logger.info('cli events refused', { ...fields, reason });
      return reason;
    }

    const { rootId, ...answer } = taken;
    if (batch.live !== undefined && answer.refused === undefined) {
      this.show(address.ownerId, rootId, conversationId, batch.live);
    }
    if (batch.events.length > 0) {
      this.logger.info('cli events taken', { ...fields, rootId, ...answer });
    }

    return answer;
  }

  /**
   * Ends the turns on the computer that another run of its desktop app began: nobody leads them, so what their open
   * calls did is not known.
   */
  async closeLostTurns(address: DesktopAddress, runId: string): Promise<void> {
    const { ownerId, installationId } = address;

    const lost = await this.conversationRows.lostCliTurns(
      ownerId,
      installationId,
      runId,
    );

    for (const conversationId of lost) {
      await this.writing(address, conversationId, (conversation) =>
        this.closeLost(conversation),
      );
    }
  }

  /**
   * Closes the conversation in the transaction of its task's end, a stopped one with its mark. A turn that runs then is
   * stopped with it: its calls stay open for the results the computer still sends, and the computer learns of the stop
   * from its next batch.
   */
  async taskEnded(end: TaskEndHookInput): Promise<void> {
    const { taskId, parentId, status } = end;
    if (status === 'stopped') {
      const parent =
        parentId === null
          ? null
          : await this.tasks.get(parentId, agentOwner(end));

      await this.history.append(taskId, [
        stopEvent(stoppedTogether(end, parent)),
      ]);
    }

    const turn = (await this.sessions.get(taskId))?.cli?.turn;
    const stopsTurn = status !== 'completed' && turn != null;

    await this.conversationRows.update(taskId, {
      closed: true,
      ...(stopsTurn && { cli: { turn: { ...turn, stopped: true } } }),
    });

    if (stopsTurn) {
      this.logger.info('cli turn stopped with its conversation', {
        agentId: taskId,
        rootId: end.rootId,
        ownerId: end.ownerId,
        status,
      });
    }
  }

  /** Runs `work` in a transaction that holds the conversation; `undefined` — this computer leads no such one. */
  private writing<T>(
    address: DesktopAddress,
    taskId: string,
    work: (conversation: LedConversation) => Promise<T>,
  ): Promise<T | undefined> {
    return withTxRetry(
      {
        db: this.db,
        logger: this.logger,
        operation: 'agents.cliHistory',
        taskId,
      },
      async () => {
        const task = await this.tasks.hold(taskId, address.ownerId);
        if (task === undefined) return undefined;

        const session = await this.sessions.get(taskId);
        return session?.cli?.installationId === address.installationId
          ? work({ task, address, session, cli: session.cli })
          : undefined;
      },
    );
  }

  private async take(
    conversation: LedConversation,
    { runId, events, stopDone }: CliEvents,
  ): Promise<(CliEventsResponse & { readonly rootId: string }) | 'gap'> {
    const { task, address, cli } = conversation;
    const { taskId, rootId } = task;
    const before = cli.feed?.runId === runId ? cli.feed.accepted : 0;
    const fresh = events.filter(({ number }) => number > before);
    if (fresh.length > 0 && fresh[0].number !== before + 1) return 'gap';

    const lastSeq = await this.messageRows.lastSeq(taskId);
    const taken = await this.takeWords(conversation, fresh);
    const { refused } = taken;
    const accepted = taken.events.at(-1)?.number ?? before;

    // The events after a refused message are still of the stopped turn.
    const endsStop =
      stopDone === true && cli.turn?.stopped === true && refused === undefined;

    if (taken.events.length === 0 && !endsStop) {
      return { rootId, accepted, lastSeq, refused, stop: cli.turn?.stopped };
    }

    const entries = await this.turnEntries(conversation);

    const folded = foldEvents(
      taken.events,
      conversation,
      lastSeq,
      openCliCalls(entries, cli.turn?.requests ?? {}),
    );

    const { end, opened } = folded;
    const state = endsStop ? { ...folded.state, turn: null } : folded.state;

    const left = endsStop
      ? closedCliCalls(folded.calls, 'interrupted', new Date().toISOString())
      : [];

    const appended = await this.records.append(
      conversation,
      [...folded.entries, ...left],
      taken.words,
    );

    // Ahead of the cards: only the task of an unfinished conversation asks.
    if (opened && (task.parentId !== null || isFinished(task.status))) {
      await this.tellTask(conversation, null);
    }

    for (const change of folded.cards) {
      if (change.kind === 'open') {
        const { request, call, quiet } = change;
        await this.cards.open(conversation, request, call, quiet);
      } else {
        await this.cards.close(conversation, change.requestId, change.answer);
      }
    }

    await this.conversationRows.update(taskId, {
      cli: { ...state, feed: { runId, accepted } },
      ...(opened && { closed: false }),
      interrupted: folded.interrupted,
    });

    // The user's own message from the window of the app.
    if (taken.events.some((event) => 'text' in event && 'files' in event)) {
      await this.conversationRows.updateRoot(rootId, address.ownerId, {
        updatedAt: NOW_MS,
      });
    }

    await this.tellReaders(conversation, state.turn !== cli.turn);

    if (end !== undefined) {
      const answer = lastAnswer(
        [...entries, ...appended],
        ({ seq }) => seq > (state.lastTurnAfterSeq ?? 0),
      );

      await this.tellEnd(conversation, end, {
        isLast: state.turn === null,
        answerSeq: answer?.seq,
      });
    }

    return {
      rootId,
      accepted,
      lastSeq: appended.at(-1)?.seq ?? lastSeq,
      refused,
      stop: state.turn?.stopped,
    };
  }

  /** Takes the server's words the events name out of the queue, up to the first ones closed before. */
  private async takeWords(
    { task: { taskId }, cli }: LedConversation,
    events: readonly CliEvent[],
  ): Promise<TakenEvents> {
    const words = new Map<string, NewHistoryEntry>();
    const named = events.filter((event) => 'messageId' in event);
    if (named.length === 0) return { events, words };

    for (const message of await this.inboxRows.listPending(taskId)) {
      const entry = wordsEntry(message);
      if (entry !== undefined) words.set(message.messageId, entry);
    }

    // The first message waits in the history, not in the queue.
    const refused = named.find(({ messageId }) =>
      messageId === taskId
        ? cli.lastTurnAfterSeq !== null
        : !words.has(messageId),
    );

    const taken =
      refused === undefined ? named : named.slice(0, named.indexOf(refused));

    const ids = taken.map(({ messageId }) => messageId);
    if (ids.length > 0) await this.inboxRows.markDelivered(taskId, ids);

    return refused === undefined
      ? { events, words }
      : {
          events: events.slice(0, events.indexOf(refused)),
          words,
          refused: refused.messageId,
        };
  }

  private turnEntries({ task, cli }: LedConversation): Promise<HistoryEntry[]> {
    return this.history.after(task.taskId, cli.lastTurnAfterSeq ?? 0);
  }

  private async closeLost(conversation: LedConversation): Promise<void> {
    const { task, address, cli } = conversation;
    // The run that led the turn has ended it meanwhile.
    if (cli.turn === null) return;

    const { requests } = cli.turn;
    const at = new Date().toISOString();
    const open = openCliCalls(await this.turnEntries(conversation), requests);
    const wasRunning = isCliTurnRunning(cli);

    await this.records.append(conversation, [
      ...closedCliCalls(open, 'unknown', at),
      // A stopped turn has its mark.
      ...(wasRunning ? [turnLost(at)] : []),
    ]);

    await this.conversationRows.update(task.taskId, {
      cli: { turn: null },
      ...(wasRunning && { interrupted: true }),
    });

    if (wasRunning) {
      for (const requestId of Object.keys(requests)) {
        await this.cards.close(conversation, requestId, { kind: 'withdrawn' });
      }

      if (task.parentId !== null) {
        await this.tellTask(conversation, LOST_ASSIGNMENT);
      }
    }

    await this.tellReaders(conversation, true);

    this.logger.info('lost cli turn closed', {
      ...address,
      agentId: task.taskId,
      rootId: task.rootId,
      runId: cli.feed?.runId,
      openCalls: open.size,
      wasRunning,
    });
  }

  /**
   * Tells the conversation's task that a turn began (`null`) or how the work on its assignment ended. A turn that began
   * wakes a finished task, as the user's own words do.
   */
  private async tellTask(
    { task, address }: LedConversation,
    end: AssignmentEnd | null,
  ): Promise<void> {
    await this.inbox.enqueue({
      ...turnChange(end),
      recipientId: task.taskId,
      ownerId: address.ownerId,
      revive: end === null,
      revivedInput: revivedInputOf(task.input, {}),
    });
  }

  /** Tells the streams of the owner about the new entries and, when it changed, the turn. */
  private async tellReaders(
    { task, address: { ownerId } }: LedConversation,
    turnChanged: boolean,
  ): Promise<void> {
    const change = { ownerId, threadId: task.rootId, agentId: task.taskId };
    await signalChange(this.signals, { ...change, kind: 'entries' });

    if (turnChanged) {
      await signalChange(this.signals, { ...change, kind: 'state' });
    }
  }

  /**
   * Tells who waits for the turn that it is over: the task of an assignment, which ends with its last turn, or the user
   * of his own conversation, whom an answer and a failure call.
   */
  private async tellEnd(
    conversation: LedConversation,
    end: TurnEnd,
    { isLast, answerSeq }: { isLast: boolean; answerSeq: number | undefined },
  ): Promise<void> {
    const { task, address } = conversation;
    if (task.parentId !== null) {
      const ended = assignmentEndOf(end);
      if (isLast && ended !== undefined) {
        await this.tellTask(conversation, ended);
      }

      return;
    }
    if (end.outcome === 'interrupted') return;

    const isFailed = end.outcome === 'failed';
    const root = { rootId: task.rootId, ownerId: address.ownerId };

    await signalAttention(
      { signals: this.signals },
      { ...task, logger: this.logger },
      isFailed ? 'failure' : 'answer',
    );

    if (isFailed) {
      await this.news.failed(root);
    } else if (answerSeq !== undefined) {
      await this.news.answered({ ...root, answerSeq });
    }
  }

  private show(
    ownerId: string,
    rootId: string,
    agentId: string,
    live: CliLiveText,
  ): void {
    this.onTextDelta({ ...live, ownerId, rootId, agentId, kind: 'text' });
  }
}
