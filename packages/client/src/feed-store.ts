import { createStore, type StoreApi } from 'zustand/vanilla';

import {
  AppsErrorCodeSchema,
  choosesTrainer,
  chosenRecords,
  CliInterruptionSchema,
  ThreadsErrorCodeSchema,
  ToolRefusalReasonSchema,
  toToolChoice,
  trainerRunOf,
  TrainingErrorCode,
  type AgentPageView,
  type AgentStatus,
  type CliChange,
  type CliChoice,
  type CliConversation,
  type CliExecutor,
  type CliInterruption,
  type CliLedState,
  type ConversationView,
  type FileSummary,
  type HistoryEntry,
  type HistoryQuery,
  type InterruptResponse,
  type LiveDelta,
  type MessageTool,
  type ModelChoice,
  type RestartResponse,
  type Screen,
  type SendMessageResponse,
  type SendRefusal,
  type ToolPair,
  type TrainerRun,
} from '@overture-os/contracts';

import { describeApiError, isApiRequestError } from './api-request';
import type { CliComputer, FeedComputer } from './cli-computer';
import {
  changedLed,
  cliDecisionOf,
  newEntries,
  withCliLed,
  type CardAnswer,
  type CliLed,
} from './cli-led';
import { cliExecutorOf, cliNameOf, cliOf } from './cli-view';
import { createCoalescedRunner } from './coalesced-runner';
import type { CliChip, Pill } from './composer-choices';
import { summariesOf } from './composer-files';
import type { ComposerFile } from './composer-seed';
import { tilesAsUploaded } from './composer-uploads';
import {
  applyDraftPart,
  draftAfterRead,
  reasoningTimesAfterRead,
  type Draft,
  type ReasoningTime,
} from './draft';
import { STOP_EVENTS } from './feed';
import { sourceKeyOf, type FeedSource } from './feed-source';
import { readOpenToolEntries, readToEnd } from './history';
import type {
  HistoryStatus,
  SendFailure,
  ShellStatusStore,
} from './shell-status-store';
import type { ThreadsApiClient } from './threads-api-client';
import {
  drawsPending,
  feedViewOf,
  isBusy,
  joinWindowMarks,
  lacksTask,
  statusOf,
  waitingDecisions,
  type FeedView,
  type OptimisticEntry,
} from './to-feed';
import { waitingTitleOf, type WaitingTitle } from './waiting-title';

/** What the user wrote and chose for a message. */
type MessageContent = {
  text: string;
  tools: readonly MessageTool[];
  files: readonly ComposerFile[];
  pills: readonly Pill[];
  screen?: Screen | undefined;
};

/** A composer's message that did not go, with everything it carried. */
type FailedMessage = SendFailure &
  MessageContent & {
    /**
     * The conversation was created for this message and is removed with it: the new chat's field returns the message,
     * this conversation's does not.
     */
    conversationRemoved: boolean;
  };

/** Whether two messages carry the same text, tools, files, mentions and open material. */
function sameContent(a: MessageContent, b: MessageContent): boolean {
  const carried = ({ text, tools, files, pills, screen }: MessageContent) =>
    JSON.stringify([
      text,
      tools.map(toToolChoice),
      files.map((file) => file.key),
      pills.map((pill) => pill.ref),
      screen,
    ]);

  return carried(a) === carried(b);
}

/**
 * The marks of the entries through `throughSeq` that `previous` read and a re-read after them does not report again:
 * the re-read's pages join theirs to these.
 */
function keepMarks(
  view: FeedView,
  previous: FeedView,
  throughSeq: number,
): FeedView {
  if (view.kind !== 'thread' || previous.kind !== 'thread') return view;

  return {
    ...view,
    starredSeqs: previous.starredSeqs.filter((seq) => seq <= throughSeq),
    unavailableMentions: previous.unavailableMentions,
  };
}

/** A run's description for an announcement: a trainer's run as its catalogue phrase, any other as it is stored. */
function runNameValue(description: string) {
  const trainerRun = trainerRunOf(description);
  if (trainerRun === null) return description;

  const { kind, ...values } = trainerRun;
  return { message: `common.trainerRuns.${kind}` as const, values };
}

/** The key of the source a feed's view shows; null before the first read. */
export const viewSourceKeyOf = (view: FeedView | null): string | null =>
  view === null
    ? null
    : sourceKeyOf(
        view.kind === 'thread'
          ? { kind: 'thread', threadId: view.threadId }
          : { kind: 'agent', agentId: view.agent.agentId },
      );

export type FeedState = {
  /**
   * Every entry read so far, with the rest of the latest page; null until the first read succeeds. Its `hasOlder` comes
   * from the first read and from each earlier window. A conversation this computer leads also shows what the server has
   * not told yet.
   */
  view: FeedView | null;
  /** The messages to a CLI its stop left unsent: the user sends or deletes each. */
  held: CliLedState['held'];
  /** The greatest `seq` read: the next re-read continues after it. */
  lastSeq: number;
  /** The last load of an earlier window failed: the feed shows the error with "Retry" in place of the button. */
  earlierFailed: boolean;
  /** The last re-read failed: `view` is what an earlier read brought, null when none did. */
  refreshFailed: boolean;
  /** The observed agent's answer and reasoning assembled from `delta` parts. */
  draft: Draft | null;
  /**
   * How long each reasoning the feed saw live took, by its answer's `seq`: kept while the store
   * lives, so a reload shows none.
   */
  reasoningTimes: ReadonlyMap<number, ReasoningTime>;
  optimistic: readonly OptimisticEntry[];
  /** The first read succeeded, or the conversation has nothing to load: it was created in this tab or is the assistant's without messages. */
  loaded: boolean;
  /** The screen's error state: the first read failed, or a read or command found nothing. */
  loadError: 'not_found' | 'failed' | null;
  /** The CLI whose first message is on its way: the feed knows its agent before the first read. */
  startingCli: CliExecutor | null;
  /** The agent was asked to interrupt its work, which has not ended yet. */
  stopping: boolean;
  /** The last interrupt did not reach the computer of the CLI: it is not connected. */
  interruptRefused: boolean;
  /** The work that runs now was started by `compact`. */
  compacting: boolean;
  /**
   * The last message the server did not accept: the composer returns its text with the refusal's notice under the field
   * — its own for a library refusal (an unavailable record, a refused first message), else the general one. The chips
   * go back to `composerSeed` through the composer's send.
   */
  sendFailure: FailedMessage | null;
};

/** How a message goes out besides its text; see `FeedStore.send`. */
type SendOptions = {
  quiet?: boolean;
  choice?: ModelChoice;
  /** What the user chose in the composer: records and plan mode; a sub-agent's chat and a trainer's conversation have none. */
  tools?: readonly MessageTool[];
  /** The composer's tiles, in their order; the message goes once each is uploaded. */
  files?: readonly ComposerFile[];
  /**
   * The field's pills: their references go as `mentions` — a message without them sends no such
   * field — and the optimistic entry shows them until the re-read.
   */
  pills?: readonly Pill[];
  /** The document or file open beside the field at the press; a trainer's conversation and a sub-agent's chat send none. */
  screen?: Screen | undefined;
  /** The message creates its conversation: a failure removes it, unless a message sent after still waits in it. */
  createsConversation?: boolean;
  /** What a message for a CLI carries besides. */
  cli?: CliSend | undefined;
};

export type CliSend = {
  /** The agent the first message starts the conversation with. */
  start?: CliChip | undefined;
  /** The model and level from this message on; left out, the conversation's own stay. */
  choice?: CliChoice | undefined;
  /** Runs once the files are uploaded and before the request; a rejection keeps the message unsent. */
  prepare: (files: readonly FileSummary[]) => Promise<void>;
};

/** The application's announcer, as far as a feed speaks through it: its own phrases and those of its parts. */
export type FeedAnnouncer = {
  getState(): {
    announce(
      key:
        | 'announce.agentQueued'
        | 'announce.waitingForAnswer'
        | 'announce.reportArrived'
        | 'announce.cliOffline'
        | `announce.cliInterrupted.${CliInterruption | 'user' | 'pendingStop'}`
        | 'announce.delegationEnded'
        | 'announce.agentEnded'
        | 'announce.thought',
      values?: Record<
        string,
        | string
        | number
        | WaitingTitle
        | {
            message:
              | `common.trainerRuns.${TrainerRun['kind']}`
              | `agents.status.${AgentStatus}`;
            values?: Record<string, string | number>;
          }
      >,
    ): void;
  };
};

export type FeedStore = StoreApi<FeedState> & {
  /** The CLIs of this computer; absent in a browser. */
  computer: FeedComputer | undefined;
  /** Speaks for this feed: the beside conversation is heard only while focus is in the panel. */
  announcer: FeedAnnouncer;
  /**
   * The first read takes the last window of the history, and its failure is the screen's load error; a later one reads
   * on from `lastSeq`, and its failure keeps the view.
   */
  load: () => Promise<void>;
  /**
   * Reads the window before the first entry and puts it in front; never rejects: a failure sets
   * `earlierFailed`, and the next call asks for the same window.
   */
  loadEarlier: () => Promise<void>;
  /**
   * Replaces the entries with the window that ends at `seq` and the page after it in one change, then reads on to
   * the end; never rejects: a failure is logged and keeps the feed.
   */
  openAt: (seq: number) => Promise<void>;
  /** Takes a part of the observed model call: the answer's text, the reasoning or a tool call's arguments. */
  applyDelta: (part: LiveDelta) => void;
  /**
   * Rejects when the server did not accept the message. `tools` — what the user chose in the composer: a message
   * without any sends no `tools` field. `quiet` — a card's button sent it: a refusal stays on the card and never
   * returns the text to the composer. `choice` — the model and level a new conversation's first message starts on.
   * `files` — the message's tiles; a message without files sends no `files` field. `pills` — the field's pills. A
   * composer's messages go in the order they were sent: one whose files still upload, or that follows such a one,
   * waits in the tray and goes once its files and the messages before it are done; it resolves or rejects when it went
   * or did not. A message that did not go leaves its text and tiles in `sendFailure`, and the ones after it go on
   * without it.
   */
  send: (text: string, options?: SendOptions) => Promise<void>;
  /**
   * Saves a conversation's model and level for its next turn, then re-reads the view, so the picker shows the saved
   * choice. Rejects on a refusal (409 `MODEL_REFUSED`); the earlier choice stays.
   */
  chooseModel: (choice: ModelChoice) => Promise<void>;
  /**
   * Stars the conversation's message `seq`, or takes the star off every message with its text, then re-reads the stars
   * of the whole window, since taking one off may clear others. Rejects when the server did not take it; a failed
   * re-read keeps this message's new mark and is only logged.
   */
  setStar: (seq: number, starred: boolean) => Promise<void>;
  /**
   * Delays the field's message to `sendAt`: past the send queue and without an optimistic entry. Re-reads the
   * conversation after the answer, so the block «Scheduled» shows the row; rejects when the server did not take it.
   */
  delay: (message: DelayedFieldMessage) => Promise<void>;
  /**
   * Sends the delayed message now and re-reads the conversation after the answer. Resolves with the refusal the row
   * keeps, or null — the message went; rejects when the request failed, 404 `DELAYED_NOT_FOUND` included.
   */
  sendDelayedNow: (delayedId: string) => Promise<SendRefusal | null>;
  /** Deletes the delayed message and re-reads the conversation after the answer; rejects as `sendDelayedNow` does. */
  deleteDelayed: (delayedId: string) => Promise<void>;
  /**
   * Takes the tool out of the conversation's permission and re-reads the conversation after the answer, whatever it is:
   * once this settles, the view's `grantedTools` is the list in force. Rejects when the server did not take it.
   */
  revokeTool: (pair: ToolPair) => Promise<void>;
  /**
   * Runs the conversation root's failed turn again, then re-reads the view, as `interrupt` does. Rejects when the
   * server did not take it: 409 `RETRY_NOT_AVAILABLE`, or another failure.
   */
  retry: () => Promise<void>;
  /**
   * Compacts the conversation root's history for the model, then re-reads the view. A 409 `COMPACT_NOT_AVAILABLE` means
   * the screen is behind the server: no error, the re-read hides the command. Rejects on another failure.
   */
  compact: () => Promise<void>;
  /** Chooses what the CLI of this computer runs on from its next turn. */
  chooseCli: (choice: CliChoice) => Promise<void>;
  /** Sends a message of `held` to the CLI. */
  sendHeld: (messageId: string) => Promise<void>;
  deleteHeld: (messageId: string) => Promise<void>;
  /** Stops the agent's work; a message is never part of it. Rejects when the server did not take it. */
  interrupt: () => Promise<void>;
  /** `allowInConversation` — "Allow in this conversation" on an MCP tool's card. */
  decide: (decisionId: string, answer: CardAnswer) => Promise<void>;
  /** Stops the agent, or a conversation's root. */
  stop: () => Promise<void>;
  /** Stops a background script by its id, then re-reads the view; a script that has already ended is a success. */
  stopScript: (scriptId: string) => Promise<void>;
  /** Resolves with the new agent the caller opens. */
  restart: () => Promise<RestartResponse>;
  /** Drops a queued read; the screen closed. */
  dispose: () => void;
};

/** What a delayed message carries: the field's content as a send takes it, and its term (ISO 8601 with an offset). */
export type DelayedFieldMessage = {
  text: string;
  sendAt: string;
  tools: readonly MessageTool[];
  /** The field's tiles, all uploaded: «Send later» is unavailable while one uploads or failed. */
  files: readonly FileSummary[];
  pills: readonly Pill[];
  screen: Screen | undefined;
};

/** The records a message carries, for its log records. */
const recordFields = (
  tools: readonly MessageTool[],
): Record<string, string> => {
  const records = chosenRecords(tools);
  return records.length === 0
    ? {}
    : { recordIds: records.map((record) => record.id).join(',') };
};

type FeedLogger = Record<
  'info' | 'warn',
  (message: string, fields?: Record<string, unknown>) => void
>;

/** Whether a message sent now waits in the tray: for a CLI — until its computer takes it. */
const goesToTray = (view: FeedView | null): boolean =>
  isBusy(view) || cliOf(view) !== null;

/** Whether the computer that runs this page leads the CLI of the view. */
const ledHere = (view: FeedView | null): boolean => cliOf(view)?.here === true;

export type CreateFeedStoreInput = {
  source: FeedSource;
  api: ThreadsApiClient;
  /** The shell's history statuses: a conversation writes `loading`, `ready`, `not_found`, `load_failed`, `deleted`. */
  status?: ShellStatusStore;
  announcer: FeedAnnouncer;
  logger: FeedLogger;
  /** A message was accepted: the conversation rises in the list. */
  onActivity?: () => void;
  /** A composer's message did not go; called before `sendFailure` shows it. */
  onNotSent?: (message: Pick<MessageContent, 'text' | 'files'>) => void;
  /** The project of a conversation started here: each message names it, since the first one the server takes creates the conversation. */
  projectId?: () => string | undefined;
  /** Whether the conversation is the user's own with the assistant: "not found" about it means that it has no messages yet. */
  isAssistant?: (threadId: string) => Promise<boolean>;
  /** The CLIs of this computer; absent in a browser. It takes every command of a conversation it leads. */
  computer?: FeedComputer | undefined;
};

export function createFeedStore({
  source,
  api,
  status,
  announcer,
  logger,
  onActivity,
  onNotSent,
  projectId = () => undefined,
  isAssistant = () => Promise.resolve(false),
  computer,
}: CreateFeedStoreInput): FeedStore {
  const ids =
    source.kind === 'thread'
      ? { threadId: source.threadId }
      : { agentId: source.agentId };

  let localSeq = 0;

  // A conversation created in this tab (`initialize()` marked it ready) has nothing to load: its feed is
  // ready at once, so the first read neither shows the skeleton nor blocks sending.
  const createdHere =
    source.kind === 'thread' &&
    status?.getState().history[source.threadId] === 'ready';

  const store = createStore<FeedState>()(() => ({
    view: null,
    held: [],
    lastSeq: 0,
    earlierFailed: false,
    refreshFailed: false,
    draft: null,
    reasoningTimes: new Map(),
    optimistic: [],
    loaded: createdHere,
    loadError: null,
    startingCli: null,
    stopping: false,
    interruptRefused: false,
    compacting: false,
    sendFailure: null,
  }));

  const { getState: get, setState: set } = store;

  /** An agent's chat is a conversation of its own, whose id is the agent's. */
  const conversationId =
    source.kind === 'thread' ? source.threadId : source.agentId;

  // What `view` is drawn from: the server's own view, and what this computer holds of a conversation it leads.
  let server: FeedView | null = null;
  let led: CliLed | null = null;
  let unfollow: (() => void) | undefined;

  /** Shows `next` of the server together with what the computer holds. */
  function show(next: FeedView, changes: Partial<FeedState> = {}): void {
    server = next;
    const lastSeq = changes.lastSeq ?? get().lastSeq;
    const turn = led?.state.turn;

    set({
      ...changes,
      lastSeq,
      view: led === null ? next : withCliLed(next, lastSeq, led),
      held: led?.state.held ?? [],
      ...(turn !== undefined && {
        stopping: turn.status === 'stopping',
        compacting: turn.status !== 'idle' && turn.compact,
      }),
    });
  }

  const setHistory = (value: HistoryStatus): void => {
    if (source.kind === 'thread') {
      status?.getState().setHistory(source.threadId, value);
    }
  };

  const readPage = (
    query: HistoryQuery,
  ): Promise<ConversationView | AgentPageView> =>
    source.kind === 'thread'
      ? api.getConversation(source.threadId, query)
      : api.getAgentPage(source.agentId, query);

  // Every read of the store waits in this one queue, so the answers of a re-read, an earlier window and a jump to an
  // entry never interleave. A job's rejection still reaches its caller through `next`.
  let tail: Promise<void> = Promise.resolve();

  function inQueue(job: () => Promise<void>): Promise<void> {
    const next = tail.then(job);
    tail = next.catch(() => undefined);
    return next;
  }

  function announce(
    previous: FeedView,
    next: FeedView,
    added: readonly HistoryEntry[],
  ): void {
    // once, when the root starts to wait for a place; its return to work is not announced.
    if (
      previous.kind === 'thread' &&
      next.kind === 'thread' &&
      previous.chat.waitReason === null &&
      next.chat.waitReason === 'agent_limit'
    ) {
      announcer.getState().announce('announce.agentQueued');
    }

    // each card new to the waiting stack, once, in the stack's order.
    const known = new Set(previous.decisions.map((d) => d.decisionId));

    for (const decision of waitingDecisions(next)) {
      if (!known.has(decision.decisionId)) {
        announcer.getState().announce('announce.waitingForAnswer', {
          title: waitingTitleOf(decision, next),
        });
      }
    }

    const cli = cliOf(next);

    const cutOff = (view: FeedView): boolean =>
      cliOf(view)?.offline === true && isBusy(view);

    if (cutOff(next) && !cutOff(previous)) {
      announcer.getState().announce('announce.cliOffline');
    }

    for (const entry of newEntries(previous, added)) {
      if (
        cli !== null &&
        entry.kind === 'event' &&
        STOP_EVENTS.has(entry.content.event)
      ) {
        const cause = CliInterruptionSchema.safeParse(entry.content.reason);

        const reason = cause.data ?? (cli.offline ? 'pendingStop' : 'user');

        announcer.getState().announce(`announce.cliInterrupted.${reason}`, {
          cli: cliNameOf(cli.executor),
        });
      }
      if (entry.kind === 'child_report') {
        announcer.getState().announce('announce.reportArrived', {
          description: runNameValue(entry.content.description),
        });
      }
    }
  }

  /** Optimistic entries a successful read retires; `eligible` existed when the read started. */
  function remaining(
    optimistic: readonly OptimisticEntry[],
    eligible: ReadonlySet<string>,
    view: FeedView,
  ): readonly OptimisticEntry[] {
    return optimistic.filter((entry) => {
      if (entry.waiting) return true;
      if (entry.first) return lacksTask(view);
      if (!eligible.has(entry.localId)) return true;
      if (entry.place === 'tray') return false;

      return view.pending.some((pending) => drawsPending(entry, pending));
    });
  }

  /** The conversation as the computer that leads it knows it. */
  function cliConversation(
    view: FeedView | null,
    lastSeq: number,
  ): CliConversation {
    const cli = cliOf(view);
    if (view === null || cli === null) {
      throw new Error('The conversation is not with a CLI');
    }

    const { placeId, executor, model, effort, firstPending } = cli;
    return {
      conversationId,
      placeId,
      executor,
      model,
      effort,
      firstPending,
      lastSeq,
      projectId:
        view.kind === 'thread'
          ? view.projectId
          : (status?.getState().projectOf[view.agent.threadId] ?? null),
    };
  }

  const shownConversation = (): CliConversation =>
    cliConversation(get().view, get().lastSeq);

  /** The computer, when it leads the conversation: it takes the commands in place of the server. */
  const leader = (): CliComputer | undefined =>
    ledHere(get().view) ? computer?.conversations : undefined;

  /** A change the computer tells of this conversation; nothing changes before the first read. */
  function followChange(change: CliChange): void {
    const { view: before, draft, lastSeq } = get();
    if (
      change.conversationId !== conversationId ||
      server === null ||
      before === null
    ) {
      return;
    }
    if (led === null) {
      // The computer has begun to lead the conversation: its snapshot holds the change.
      void follow(server, lastSeq).then(() => server && show(server));
      return;
    }
    if (change.kind === 'text') {
      set({
        draft: applyDraftPart(draft, { ...change, at: Date.now() }),
      });

      return;
    }

    led = changedLed(led, change);

    show(server, {
      draft: draftAfterRead({
        draftAtStart: draft,
        draft,
        added: change.kind === 'entries' ? change.entries : [],
        status: led.state.turn.status === 'idle' ? 'idle' : 'working',
      }),
    });

    const { view } = get();
    if (view !== null) {
      announce(before, view, change.kind === 'entries' ? change.entries : []);
    }
  }

  /**
   * Takes what the computer holds of the conversation and follows its changes from then on. Never rejects: without the
   * computer the feed is the server's.
   */
  async function follow(view: FeedView, lastSeq: number): Promise<void> {
    if (computer === undefined || !ledHere(view)) return;

    unfollow ??= computer.conversations.onChange(followChange);

    try {
      const snapshot = await computer.conversations.open(
        cliConversation(view, lastSeq),
      );

      led = snapshot;
      if (!snapshot?.live) return;

      const live = { ...snapshot.live, offset: 0, at: Date.now() };
      set({ draft: applyDraftPart(get().draft, { ...live, kind: 'text' }) });
    } catch (error) {
      logger.warn('feed not followed on the computer', {
        ...ids,
        error: String(error),
      });
    }
  }

  /** One read: the last window until the first success, then from `lastSeq`; never rejects. */
  async function read(): Promise<void> {
    const before = get();
    const refreshing = before.loaded;
    const eligible = new Set(before.optimistic.map((entry) => entry.localId));
    // A closed conversation read again stays closed until the answer.
    if (!refreshing && before.loadError !== 'not_found') setHistory('loading');

    let result;
    let updated: Map<number, HistoryEntry>;

    try {
      result = await readToEnd(readPage, refreshing ? before.lastSeq : null);
      updated = await readOpenToolEntries(readPage, server?.entries ?? []);
    } catch (error) {
      const description = describeApiError(error);
      if (
        description.kind === 'not_found' &&
        source.kind === 'thread' &&
        (await isAssistant(source.threadId))
      ) {
        logger.info('feed of the assistant has no messages yet', ids);
        set({ loaded: true, loadError: null });
        setHistory('ready');
      } else if (description.kind === 'not_found') {
        logger.warn('feed view not found', { ...description, ...ids });
        setHistory('not_found');
        set({ loadError: 'not_found' });
      } else if (refreshing) {
        logger.warn('feed refresh failed', { ...description, ...ids });
        set({ refreshFailed: true });
      } else {
        logger.warn('feed load failed', { ...description, ...ids });
        setHistory('load_failed');
        set({ loadError: 'failed' });
      }

      return;
    }

    const { page, pages, added, lastSeq } = result;
    const pageView = feedViewOf(page);

    // The computer learns from the window that the server has taken the first message.
    const delivered =
      cliOf(server)?.firstPending === true && !cliOf(pageView)?.firstPending;

    if (led === null || delivered) await follow(pageView, lastSeq);

    const current = get();

    // A re-read page says nothing of the entries before the feed: `hasOlder` and their marks stay the feed's own.
    const view: FeedView =
      refreshing && server !== null
        ? joinWindowMarks(
            keepMarks(
              {
                ...pageView,
                hasOlder: server.hasOlder,
                entries: [
                  ...server.entries.map(
                    (entry) => updated.get(entry.seq) ?? entry,
                  ),
                  ...added,
                ],
              },
              server,
              before.lastSeq,
            ),
            pages,
          )
        : joinWindowMarks({ ...pageView, entries: added }, pages);

    show(view, {
      lastSeq,
      draft: draftAfterRead({
        draftAtStart: before.draft,
        draft: current.draft,
        added,
        status: led === null ? statusOf(view) : 'working',
      }),
      reasoningTimes: reasoningTimesAfterRead({
        times: current.reasoningTimes,
        draft: current.draft,
        added,
        now: Date.now(),
      }),
      optimistic: remaining(current.optimistic, eligible, view),
      ...(!isBusy(view) && {
        stopping: false,
        interruptRefused: false,
        compacting: false,
      }),
      loaded: true,
      loadError: null,
      refreshFailed: false,
    });

    if (view.kind === 'thread') {
      status
        ?.getState()
        .noteProjects([{ id: view.threadId, projectId: view.projectId }]);
    }

    setHistory('ready');
    // Announced only after a re-read: the first load announces nothing.
    const shown = get().view;
    if (refreshing && current.view !== null && shown !== null) {
      announce(current.view, shown, added);
    }
  }

  const reads = createCoalescedRunner(() => inQueue(read), {
    minIntervalMs: 0,
  });

  /** The window before the first entry goes in front; the conversation's facts stay those of the newer read. */
  async function readEarlier(): Promise<void> {
    const before = server;
    const first = before?.entries[0];
    if (before?.hasOlder !== true || first === undefined) return;

    set({ earlierFailed: false });
    let page: ConversationView | AgentPageView;

    try {
      page = await readPage({ beforeSeq: first.seq });
    } catch (error) {
      logger.warn('feed earlier load failed', {
        ...describeApiError(error),
        ...ids,
        beforeSeq: first.seq,
      });

      set({ earlierFailed: true });
      return;
    }

    if (server === null) return;

    show(
      joinWindowMarks(
        {
          ...server,
          hasOlder: page.hasOlder,
          entries: [...page.entries, ...server.entries],
        },
        [page],
      ),
    );
  }

  /** The window that ends at `seq` and the page after it replace the entries in one change. */
  async function readAround(seq: number): Promise<void> {
    let older: ConversationView | AgentPageView;
    let newer: ConversationView | AgentPageView;

    try {
      older = await readPage({ beforeSeq: seq + 1 });
      newer = await readPage({ afterSeq: seq });
    } catch (error) {
      logger.warn('feed open at entry failed', {
        ...describeApiError(error),
        ...ids,
        seq,
      });

      return;
    }

    const entries = [...older.entries, ...newer.entries];

    show(
      joinWindowMarks(
        { ...feedViewOf(newer), hasOlder: older.hasOlder, entries },
        [older],
      ),
      {
        lastSeq: Math.max(seq, entries.at(-1)?.seq ?? seq),
        earlierFailed: false,
        refreshFailed: false,
      },
    );

    // The rest of the history comes with the ordinary re-read, below the match; not awaited — it queues after this job.
    if (newer.nextAfterSeq !== null) void reads.request();
  }

  /** Adds an entry at the end, or in place of the waiting entry `replaces`, so the tray keeps the order of sends. */
  function addOptimistic(
    entry: Omit<OptimisticEntry, 'localId' | 'createdAt'>,
    replaces: string | null = null,
  ): string {
    localSeq += 1;

    const added: OptimisticEntry = {
      ...entry,
      localId: `${localSeq}`,
      createdAt: new Date().toISOString(),
    };

    set(({ optimistic }) => ({
      optimistic: optimistic.some((e) => e.localId === replaces)
        ? optimistic.map((e) => (e.localId === replaces ? added : e))
        : [...optimistic, added],
    }));

    return added.localId;
  }

  const dropOptimistic = (localId: string | null): void => {
    if (localId === null) return;

    set(({ optimistic }) => ({
      optimistic: optimistic.filter((e) => e.localId !== localId),
    }));
  };

  /** Logs a failed command once, applies what a 404 means for the screen, and rethrows. */
  async function command<T>(
    name: string,
    run: () => Promise<T>,
    extra: Record<string, string> = {},
  ): Promise<T> {
    try {
      return await run();
    } catch (error) {
      const description = describeApiError(error);

      logger.warn(`feed command ${name} failed`, {
        ...description,
        ...ids,
        ...extra,
      });

      if (isApiRequestError(error) && error.kind === 'not_found') {
        if (error.code === 'AGENT_NOT_FOUND' && source.kind === 'agent') {
          set({ loadError: 'not_found' });
        }
        // The decision is gone, perhaps with its conversation: the re-read tells which.
        if (error.code === 'DECISION_NOT_FOUND') await reads.request();
      }
      // The screen is behind the server: the re-read puts the reason in the field's place.
      if (
        isApiRequestError(error) &&
        (error.code === TrainingErrorCode.TRAINER_NOT_ACCEPTING ||
          error.code === AppsErrorCodeSchema.enum.PLUGIN_OFF ||
          error.code === AppsErrorCodeSchema.enum.ACTION_UNAVAILABLE)
      ) {
        await reads.request();
      }

      throw error;
    }
  }

  /** The stars of every entry read: the window from its first entry again, whose pages each report their own. */
  async function rereadStars(): Promise<void> {
    const first = server?.entries[0];
    if (first === undefined) return;

    let pages: (ConversationView | AgentPageView)[];

    try {
      ({ pages } = await readToEnd(readPage, Math.max(first.seq - 1, 0)));
    } catch (error) {
      logger.warn('feed stars re-read failed', {
        ...describeApiError(error),
        ...ids,
      });

      return;
    }

    if (server?.kind === 'thread') {
      show(joinWindowMarks({ ...server, starredSeqs: [] }, pages));
    }
  }

  type Accepted = Pick<OptimisticEntry, 'messageId' | 'first'>;

  /** The conversation has no task yet: this message would start its root (409 `START_REFUSED`). */
  function firstMessage(): boolean {
    if (source.kind !== 'thread') return false;

    const { view, optimistic } = get();
    const noTask = view === null || lacksTask(view);
    return noTask && !optimistic.some((entry) => entry.first);
  }

  /** One request of a message under `sendKey`; its files are uploaded. Null — the computer took it and shows it itself. */
  type Send = (
    sendKey: string,
    message: MessageContent,
  ) => Promise<Accepted | null>;

  /** How `post` sends a message. */
  type Delivery = {
    sendKey: string;
    call: Send;
    quiet: boolean;
    /** The message's waiting tray entry, which its accepted entry replaces. */
    waitingId: string | null;
    createsConversation: boolean;
  };

  /**
   * Sends a message, its files uploaded; once the server accepted it, puts the optimistic entry in the tray or the
   * feed, as the conversation stood when the request went. The caller re-reads. A refused or lost request leaves no
   * entry and keeps the message and its send key for the composer: the composer's next send repeats that key if its
   * content is the same. A quiet send leaves the composer's failure alone.
   */
  async function post(
    message: MessageContent,
    { sendKey, call, quiet, waitingId, createsConversation }: Delivery,
  ): Promise<void> {
    const where = firstMessage() ? 'first_message' : 'message';

    const place =
      where === 'message' && goesToTray(get().view) ? 'tray' : 'feed';

    let accepted: Accepted | null;

    try {
      accepted = await call(sendKey, message);
    } catch (error) {
      dropOptimistic(waitingId);

      if (!quiet) {
        fail(message, { sendKey, cause: error, where, createsConversation });
      }

      throw error;
    }

    const { text, files, tools, pills } = message;

    if (accepted === null) {
      dropOptimistic(waitingId);
    } else {
      addOptimistic(
        {
          text,
          files: files.length,
          attached: summariesOf(files),
          waiting: false,
          place,
          tools,
          pills,
          ...accepted,
        },
        waitingId,
      );
    }

    onActivity?.();
  }

  /** The composer's message did not go: `sendFailure` keeps what the composer gets back. */
  function fail(
    message: MessageContent,
    {
      where,
      createsConversation,
      uploadFailed = false,
      ...failure
    }: Pick<SendFailure, 'sendKey' | 'cause'> & {
      where: 'first_message' | 'message';
      createsConversation: boolean;
      uploadFailed?: boolean;
    },
  ): void {
    const { tools } = message;
    // A trainer's refusal names the agent being trained, kept after its deletion.
    const name = get().view?.training?.agentName ?? undefined;
    const [record, ...others] = chosenRecords(tools);
    onNotSent?.(message);

    set({
      startingCli: null,
      sendFailure: {
        ...message,
        ...failure,
        uploadFailed,
        conversationRemoved:
          createsConversation &&
          !get().optimistic.some((entry) => entry.waiting),
        context: {
          // A message for the trainer is refused as its start.
          where: choosesTrainer(tools) ? 'test_run' : where,
          // A refused skill chip names its skill; a refusal of several records names none.
          ...(record !== undefined &&
            others.length === 0 && { kind: record.kind, name: record.name }),
          ...(name !== undefined && { name }),
        },
      },
    });
  }

  // The composer's sends in the order they were made: each goes once the server accepted or
  // refused the ones before it, without waiting for their re-read; never rejects.
  let outbox: Promise<unknown> = Promise.resolve();

  /**
   * A composer's message waits for its files and for the messages sent before it, then goes; while it waits it stands
   * in the tray. The send key is taken at the press: that of the failed message when this one repeats
   * it unchanged, else new: the server drops a message under a key it has already taken.
   */
  function inOrder(
    message: MessageContent,
    call: Send,
    createsConversation: boolean,
  ): Promise<void> {
    const { text, tools, files: tiles } = message;
    const failed = get().sendFailure;

    const sendKey =
      failed !== null && sameContent(failed, message)
        ? failed.sendKey
        : crypto.randomUUID();

    set({ sendFailure: null });
    const ahead = outbox;

    const waits =
      tiles.some((tile) => tile.status !== 'uploaded') ||
      get().optimistic.some((entry) => entry.waiting);

    const waitingId = waits
      ? addOptimistic({
          text,
          files: tiles.length,
          attached: [],
          waiting: true,
          place: 'tray',
          tools,
          messageId: null,
          first: false,
        })
      : null;

    if (waits) {
      logger.info('feed message waits', { ...ids, files: tiles.length });
    }

    const asUploaded = tilesAsUploaded(tiles);

    const posted = (async () => {
      try {
        await Promise.all([ahead, ...tiles.map((tile) => tile.outcome)]);
      } catch (error) {
        // The upload's own failure is logged where it ended; here the message is dropped.
        logger.warn('feed message not sent: upload failed', {
          ...ids,
          files: tiles.length,
        });

        dropOptimistic(waitingId);

        fail(
          { ...message, files: asUploaded() },
          {
            sendKey,
            cause: error,
            where: firstMessage() ? 'first_message' : 'message',
            createsConversation,
            uploadFailed: true,
          },
        );

        throw error;
      }

      await post(
        { ...message, files: asUploaded() },
        { sendKey, call, quiet: false, waitingId, createsConversation },
      );
    })();

    // A message that failed early still holds the ones after it until the ones before it are done.
    outbox = Promise.allSettled([ahead, posted]);
    return posted.then(reread);
  }

  /** Reads what a command changed; what the computer changed it tells itself. */
  function reread(): Promise<void> {
    return leader() === undefined ? reads.request() : Promise.resolve();
  }

  const sendCall = (
    sendKey: string,
    { text, tools, files, pills, screen }: MessageContent,
    { choice, cli }: SendOptions,
  ): Promise<SendMessageResponse> => {
    const project = projectId();

    // Each tile is uploaded by now: the message waited for its files.
    const attached = files.length > 0 && {
      files: summariesOf(files).map((summary) => summary.id),
    };

    return source.kind === 'thread'
      ? api.sendThreadMessage(source.threadId, text, sendKey, {
          ...(tools.length > 0 && { tools: tools.map(toToolChoice) }),
          // Only the message that starts the conversation may carry a choice.
          ...(firstMessage() && choice),
          ...attached,
          ...(pills.length > 0 && { mentions: pills.map((pill) => pill.ref) }),
          ...(screen !== undefined && { screen }),
          ...(project !== undefined && { projectId: project }),
          ...(cli?.start !== undefined && {
            agentId: cli.start.id,
            cli: cli.choice,
          }),
        })
      : api.sendAgentMessage(source.agentId, text, sendKey, { ...attached });
  };

  /** The files of a message for a CLI are on the computer, and its folder is known, before the server hears of it. */
  async function preparePlace(
    { prepare }: CliSend,
    files: readonly ComposerFile[],
  ): Promise<void> {
    try {
      await prepare(summariesOf(files));
    } catch (error) {
      logger.info('feed message not sent: its place is not ready', {
        ...ids,
        error: String(error),
      });

      throw error;
    }
  }

  const interruptCall = (): Promise<InterruptResponse> =>
    source.kind === 'thread'
      ? api.interruptThread(source.threadId)
      : api.interruptAgent(source.agentId);

  function threadOnly(name: string): string {
    if (source.kind !== 'thread') {
      throw new Error(`${name} is a conversation command`);
    }

    return source.threadId;
  }

  /** A command whose outcome is logged and after which the conversation is re-read, whatever the answer. */
  async function rereadCommand<T>(
    name: string,
    run: () => Promise<T>,
    extra: Record<string, string> = {},
  ): Promise<T> {
    try {
      const result = await command(name, run, extra);
      logger.info(`feed command ${name} done`, { ...ids, ...extra });
      return result;
    } finally {
      await reads.request();
    }
  }

  /** A command only the computer that leads the conversation takes. */
  async function computerCommand(
    name: string,
    run: (here: CliComputer) => Promise<void>,
    extra: Record<string, string> = {},
  ): Promise<void> {
    const here = leader();
    if (here === undefined) {
      throw new Error(`${name} needs the computer of the CLI`);
    }

    await command(name, () => run(here), extra);
  }

  function agentOnly(name: string): string {
    if (source.kind !== 'agent') throw new Error(`${name} is an agent command`);

    return source.agentId;
  }

  return Object.assign(store, {
    computer,
    announcer,
    load: () => reads.request(),
    loadEarlier: () => inQueue(readEarlier),
    openAt: (seq: number) => inQueue(() => readAround(seq)),
    applyDelta: (part: LiveDelta) => {
      // The computer tells the text of the CLI it leads itself.
      if (led !== null) return;

      const draft = applyDraftPart(get().draft, { ...part, at: Date.now() });
      if (draft !== get().draft) set({ draft });
    },
    send: (text: string, options: SendOptions = {}) => {
      // Only a conversation's message carries tools and the open material; a trainer's never does.
      const { tools = [], screen } =
        source.kind === 'thread' && get().view?.training?.isRoot !== true
          ? options
          : {};

      const message: MessageContent = {
        text,
        tools,
        files: options.files ?? [],
        pills: options.pills ?? [],
        screen,
      };

      const call: Send = async (sendKey, uploaded) => {
        // A refusal of a message with records is logged by `command` with `recordIds` and its code.
        const extra = recordFields(tools);
        if (options.cli !== undefined) {
          await preparePlace(options.cli, uploaded.files);
        }

        const here = leader();
        if (here !== undefined) {
          await command('send', () =>
            here.send(shownConversation(), {
              text: uploaded.text,
              files: summariesOf(uploaded.files),
              ...(options.cli?.choice && { choice: options.cli.choice }),
            }),
          );

          return null;
        }

        const { messageId } = await command(
          'send',
          () => sendCall(sendKey, uploaded, options),
          extra,
        );

        if (chosenRecords(tools).length > 0) {
          logger.info('feed command send done', {
            ...ids,
            ...extra,
            outcome: 'accepted',
          });
        }

        // A null `messageId` is the conversation's first message: it becomes the task.
        return { messageId, first: messageId === null };
      };

      if (options.cli?.start !== undefined) {
        set({ startingCli: options.cli.start.cli });
      }
      // A card's button sends at once, out of the composer's order, under a key of its own.
      if (options.quiet === true) {
        return post(message, {
          sendKey: crypto.randomUUID(),
          call,
          quiet: true,
          waitingId: null,
          createsConversation: false,
        }).then(reread);
      }

      return inOrder(message, call, options.createsConversation ?? false);
    },
    chooseModel: async (choice: ModelChoice) => {
      const threadId = threadOnly('chooseModel');

      await command('model', () => api.setThreadModel(threadId, choice), {
        model: choice.model,
        reasoning: choice.reasoning,
      });

      await reads.request();
    },
    setStar: async (seq: number, starred: boolean) => {
      const threadId = threadOnly('setStar');

      await command(
        starred ? 'star' : 'unstar',
        () =>
          starred
            ? api.starMessage(threadId, seq)
            : api.unstarMessage(threadId, seq),
        { seq: `${seq}` },
      );

      if (server?.kind === 'thread') {
        show({
          ...server,
          starredSeqs: starred
            ? [...server.starredSeqs, seq]
            : server.starredSeqs.filter((other) => other !== seq),
        });
      }

      await inQueue(rereadStars);
    },
    delay: async ({ tools, files, pills, ...message }: DelayedFieldMessage) => {
      const threadId = threadOnly('delay');

      await rereadCommand(
        'delay',
        () =>
          api.delayMessage(threadId, {
            ...message,
            tools: tools.map(toToolChoice),
            files: files.map((file) => file.id),
            mentions: pills.map((pill) => pill.ref),
          }),
        recordFields(tools),
      );
    },
    sendDelayedNow: async (delayedId: string) => {
      const threadId = threadOnly('sendDelayedNow');

      const { refusal } = await rereadCommand(
        'send delayed',
        () => api.sendDelayed(threadId, delayedId),
        { delayedId },
      );

      return refusal;
    },
    deleteDelayed: async (delayedId: string) => {
      const threadId = threadOnly('deleteDelayed');

      await rereadCommand(
        'delete delayed',
        () => api.deleteDelayed(threadId, delayedId),
        { delayedId },
      );
    },
    revokeTool: async ({ server, tool }: ToolPair) => {
      const threadId = threadOnly('revokeTool');

      await rereadCommand(
        'revoke tool',
        () => api.revokeTool(threadId, { server, tool }),
        { server, tool },
      );
    },
    retry: async () => {
      const threadId = threadOnly('retry');
      await command('retry', () => api.retryThread(threadId));
      await reads.request();
    },
    chooseCli: (choice: CliChoice) =>
      computerCommand('choose cli model', (here) =>
        here.choose(shownConversation(), choice),
      ),
    sendHeld: (messageId: string) =>
      computerCommand(
        'send held',
        (here) => here.sendHeld(conversationId, messageId),
        { messageId },
      ),
    deleteHeld: (messageId: string) =>
      computerCommand(
        'delete held',
        (here) => here.deleteHeld(conversationId, messageId),
        { messageId },
      ),
    compact: async () => {
      const here = leader();
      if (here !== undefined) {
        await command('compact', () => here.compact(shownConversation()));
        return;
      }

      const threadId = threadOnly('compact');

      try {
        await command('compact', () => api.compactThread(threadId));
        set({ compacting: true });
      } catch (error) {
        if (
          !isApiRequestError(error) ||
          error.code !== ThreadsErrorCodeSchema.enum.COMPACT_NOT_AVAILABLE
        ) {
          throw error;
        }
      }

      await reads.request();
    },
    interrupt: async () => {
      const here = leader();
      if (here !== undefined) {
        await command('interrupt', () => here.interrupt(conversationId));
        return;
      }

      set({ stopping: true, interruptRefused: false });

      try {
        await command('interrupt', interruptCall);
      } catch (error) {
        set({
          stopping: false,
          interruptRefused:
            isBusy(get().view) &&
            isApiRequestError(error) &&
            error.reason === ToolRefusalReasonSchema.enum.desktop_offline,
        });

        throw error;
      }

      await reads.request();
    },
    decide: async (decisionId: string, answer: CardAnswer) => {
      const { view } = get();

      const asker = view?.decisions.find(
        (decision) => decision.decisionId === decisionId,
      )?.agentId;

      const ofCli = asker !== undefined && cliExecutorOf(view, asker) !== null;

      await command(
        'decide',
        async () => {
          if (computer !== undefined && ofCli) {
            await computer.conversations.decide(
              asker,
              decisionId,
              cliDecisionOf(answer),
            );
          } else {
            await api.decide(decisionId, answer);
          }
        },
        { decisionId },
      );

      await reread();
    },
    stop: async () => {
      // A conversation stops its root, whose id is the conversation's (a training's "Stop").
      await command('stop', () => api.stopAgent(conversationId));
      await reads.request();
    },
    stopScript: async (scriptId: string) => {
      await command('stop script', () => api.stopAgent(scriptId), { scriptId });
      await reads.request();
    },
    restart: async () => {
      const agentId = agentOnly('restart');

      // A refusal (409 `START_REFUSED` included) is logged by `command` with `agentId` and its code.
      const response = await command('restart', () =>
        api.restartAgent(agentId),
      );

      logger.info('feed command restart done', {
        agentId,
        outcome: 'started',
        newAgentId: response.agentId,
      });

      await reads.request();
      return response;
    },
    dispose: () => {
      reads.cancel();
      unfollow?.();
    },
  });
}
