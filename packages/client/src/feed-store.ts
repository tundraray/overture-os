import {
  AppsErrorCodeSchema,
  CliInterruptionSchema,
  ThreadsErrorCodeSchema,
  TrainingErrorCode,
  choosesTrainer,
  chosenRecords,
  type CliChoice,
  type CliExecutor,
  type CliInterruption,
  type ConversationView,
  type LiveDelta,
  type AgentPageView,
  type AgentStatus,
  type DecisionRequest,
  type SendRefusal,
  type FileSummary,
  type HistoryEntry,
  type HistoryQuery,
  type InterruptResponse,
  type MessageTool,
  type ModelChoice,
  type RestartResponse,
  type Screen,
  type SendMessageResponse,
  type ToolPair,
  toToolChoice,
  trainerRunOf,
  type TrainerRun,
} from '@overture-os/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';

import { waitingTitleOf, type WaitingTitle } from './waiting-title';
import { cliNameOf, cliOf } from './cli-view';
import { STOP_EVENTS } from './feed';
import type {
  HistoryStatus,
  SendFailure,
  ShellStatusStore,
} from './shell-status-store';
import type { ComposerFile } from './composer-seed';
import type { CliChip, Pill } from './composer-choices';
import { tilesAsUploaded } from './composer-uploads';
import { sourceKeyOf, type FeedSource } from './feed-source';
import { summariesOf } from './composer-files';
import { createCoalescedRunner } from './coalesced-runner';
import { readOpenToolEntries, readToEnd } from './history';
import {
  applyDraftPart,
  draftAfterRead,
  reasoningTimesAfterRead,
  type Draft,
  type ReasoningTime,
} from './draft';
import type { ThreadsApiClient } from './threads-api-client';
import { describeApiError, isApiRequestError } from './api-request';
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
 * The marks of the entries through `throughSeq` that `previous` read and a re-read after them does not report again
 * (composer-context DC-5, KD-6): the re-read's pages join theirs to these.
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
   * from the first read and from each earlier window (live-feed KD-2).
   */
  view: FeedView | null;
  /** The greatest `seq` read: the next re-read continues after it. */
  lastSeq: number;
  /** The last load of an earlier window failed: the feed shows MC-1 with "Retry" in place of the button (KD-2). */
  earlierFailed: boolean;
  /** The last re-read failed: `view` is what an earlier read brought, null when none did. */
  refreshFailed: boolean;
  /** The observed agent's answer and reasoning assembled from `delta` parts. */
  draft: Draft | null;
  /**
   * How long each reasoning the feed saw live took, by its answer's `seq` (chat-elements KD-4): kept while the store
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
  /** The work that runs now was started by `compact`. */
  compacting: boolean;
  /**
   * The last message the server did not accept: the composer returns its text with the refusal's notice
   * under the field — MC-16 for a library refusal (an unavailable record, a refused first message), else MC-27.
   * The chips go back to `composerSeed` through the composer's send (KD-5).
   */
  sendFailure: FailedMessage | null;
};

/** How a message goes out besides its text; see `FeedStore.send`. */
type SendOptions = {
  quiet?: boolean;
  choice?: ModelChoice;
  /** What the user chose in the composer: records and plan mode; a sub-agent's chat and a trainer's conversation have none. */
  tools?: readonly MessageTool[];
  /** The composer's tiles, in their order; the message goes once each is uploaded (conversation-files KD-1, KD-3). */
  files?: readonly ComposerFile[];
  /**
   * The field's pills (composer-context KD-2): their references go as `mentions` — a message without them sends no such
   * field — and the optimistic entry shows them until the re-read (Flow 1).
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
        | `announce.cliInterrupted.${CliInterruption | 'user'}`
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
  /** Speaks for this feed: the beside conversation is heard only while focus is in the panel. */
  announcer: FeedAnnouncer;
  /**
   * The first read takes the last window of the history, and its failure is the screen's load error; a later one
   * reads on from `lastSeq`, and its failure keeps the view (design-web.md, Error handling).
   */
  load: () => Promise<void>;
  /**
   * Reads the window before the first entry and puts it in front (live-feed KD-2); never rejects: a failure sets
   * `earlierFailed`, and the next call asks for the same window.
   */
  loadEarlier: () => Promise<void>;
  /**
   * Replaces the entries with the window that ends at `seq` and the page after it in one change, then reads on to
   * the end (live-feed KD-4); never rejects: a failure is logged and keeps the feed.
   */
  openAt: (seq: number) => Promise<void>;
  /** Takes a part of the observed model call: the answer's text, the reasoning or a tool call's arguments. */
  applyDelta: (part: LiveDelta) => void;
  /**
   * Rejects when the server did not accept the message. `tools` — what the user chose in the
   * composer (KD-5, Invariant 4): a message without any sends no `tools` field. `quiet` — a card's button sent it: a refusal
   * stays on the card and never returns the text to the composer (create-and-test KD-4). `choice` — the model and
   * level a new conversation's first message starts on (turn-context KD-1). `files` — the message's tiles; a message without files sends no `files`
   * field. `pills` — the field's pills (composer-context KD-2). A composer's messages go in the order they were sent (conversation-files KD-3, Invariant 2): one whose files
   * still upload, or that follows such a one, waits in the tray and goes once its files and the messages before it are
   * done; it resolves or rejects when it went or did not. A message that did not go leaves its text and tiles in
   * `sendFailure`, and the ones after it go on without it.
   */
  send: (text: string, options?: SendOptions) => Promise<void>;
  /**
   * Saves a conversation's model and level for its next turn, then re-reads the view, so the picker shows the saved
   * choice (turn-context KD-1, Flow 1). Rejects on a refusal (409 `MODEL_REFUSED`); the earlier choice stays.
   */
  chooseModel: (choice: ModelChoice) => Promise<void>;
  /**
   * Stars the conversation's message `seq`, or takes the star off every message with its text (composer-context Flow 5,
   * design-server.md DC-12), then re-reads the stars of the whole window, since taking one off may clear others. Rejects
   * when the server did not take it; a failed re-read keeps this message's new mark and is only logged.
   */
  setStar: (seq: number, starred: boolean) => Promise<void>;
  /**
   * Delays the field's message to `sendAt` (composer-context KD-5, Flow 3): past the send queue and without an optimistic
   * entry (Invariant 3). Re-reads the conversation after the answer, so the block «Scheduled» shows the row; rejects
   * when the server did not take it.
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
   * Runs the conversation root's failed turn again, then re-reads the view, as `interrupt` does (turn-context KD-4,
   * Flow 3). Rejects when the server did not take it: 409 `RETRY_NOT_AVAILABLE`, or another failure.
   */
  retry: () => Promise<void>;
  /**
   * Compacts the conversation root's history for the model, then re-reads the view (context-compaction KD-10, Flow 4).
   * A 409 `COMPACT_NOT_AVAILABLE` means the screen is behind the server: no error, the re-read hides the command.
   * Rejects on another failure.
   */
  compact: () => Promise<void>;
  /** Stops the agent's work; a message is never part of it. Rejects when the server did not take it. */
  interrupt: () => Promise<void>;
  /** `allowInConversation` — "Allow in this conversation" on an MCP tool's card (KD-6). */
  decide: (decisionId: string, decision: DecisionRequest) => Promise<void>;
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
  /** The field's tiles, all uploaded: «Send later» is unavailable while one uploads or failed (AC-11.5). */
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

/** Whether a message sent now waits in the tray: a CLI takes it at once unless a card or its compaction holds it. */
const goesToTray = ({
  view,
  compacting,
}: Pick<FeedState, 'view' | 'compacting'>): boolean =>
  compacting ||
  (isBusy(view) && (cliOf(view) === null || waitingDecisions(view).length > 0));

/** Whether these entries tell that a CLI is done compacting its context; a held message's turn may follow at once. */
const endsCompaction = (added: readonly HistoryEntry[]): boolean =>
  added.some(
    (entry) =>
      entry.kind === 'event' &&
      (entry.content.event === 'compacted' ||
        entry.content.event === 'compaction_failed'),
  );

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
    compacting: false,
    sendFailure: null,
  }));
  const { getState: get, setState: set } = store;

  const setHistory = (value: HistoryStatus): void => {
    if (source.kind === 'thread')
      status?.getState().setHistory(source.threadId, value);
  };

  const readPage = (
    query: HistoryQuery,
  ): Promise<ConversationView | AgentPageView> =>
    source.kind === 'thread'
      ? api.getConversation(source.threadId, query)
      : api.getAgentPage(source.agentId, query);

  // Every read of the store waits in this one queue, so the answers of a re-read, an earlier window and a jump to an
  // entry never interleave (live-feed §C3). A job's rejection still reaches its caller through `next`.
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
    // turn-context MC-8: once, when the root starts to wait for a place; its return to work is not announced.
    if (
      previous.kind === 'thread' &&
      next.kind === 'thread' &&
      previous.chat.waitReason === null &&
      next.chat.waitReason === 'agent_limit'
    )
      announcer.getState().announce('announce.agentQueued');
    // feed-widgets MC-7: each card new to the waiting stack, once, in the stack's order.
    const known = new Set(previous.decisions.map((d) => d.decisionId));
    for (const decision of waitingDecisions(next)) {
      if (!known.has(decision.decisionId))
        announcer.getState().announce('announce.waitingForAnswer', {
          title: waitingTitleOf(decision, next),
        });
    }
    const cli = cliOf(next);
    if (cli?.offline === true && cliOf(previous)?.offline !== true)
      announcer.getState().announce('announce.cliOffline');
    for (const entry of added) {
      if (
        cli !== null &&
        entry.kind === 'event' &&
        STOP_EVENTS.has(entry.content.event)
      ) {
        const cause = CliInterruptionSchema.safeParse(entry.content.reason);
        announcer
          .getState()
          .announce(`announce.cliInterrupted.${cause.data ?? 'user'}`, {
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

  /** Optimistic entries a successful read retires (KD-4); `eligible` existed when the read started. */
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
      updated = await readOpenToolEntries(readPage, before.view?.entries ?? []);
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
    const current = get();
    const pageView = feedViewOf(page);
    // A re-read page says nothing of the entries before the feed: `hasOlder` and their marks stay the feed's own.
    const view: FeedView =
      refreshing && current.view !== null
        ? joinWindowMarks(
            keepMarks(
              {
                ...pageView,
                hasOlder: current.view.hasOlder,
                entries: [
                  ...current.view.entries.map(
                    (entry) => updated.get(entry.seq) ?? entry,
                  ),
                  ...added,
                ],
              },
              current.view,
              before.lastSeq,
            ),
            pages,
          )
        : joinWindowMarks({ ...pageView, entries: added }, pages);
    set({
      view,
      lastSeq,
      draft: draftAfterRead({
        draftAtStart: before.draft,
        draft: current.draft,
        added,
        status: statusOf(view),
      }),
      reasoningTimes: reasoningTimesAfterRead({
        times: current.reasoningTimes,
        draft: current.draft,
        added,
        now: Date.now(),
      }),
      optimistic: remaining(current.optimistic, eligible, view),
      ...(!isBusy(view) && { stopping: false }),
      ...((!isBusy(view) || endsCompaction(added)) && { compacting: false }),
      loaded: true,
      loadError: null,
      refreshFailed: false,
    });
    if (view.kind === 'thread')
      status
        ?.getState()
        .noteProjects([{ id: view.threadId, projectId: view.projectId }]);
    setHistory('ready');
    // MC-25 only from a re-read: the first load announces nothing.
    if (refreshing && before.view !== null) announce(before.view, view, added);
  }

  const reads = createCoalescedRunner(() => inQueue(read), {
    minIntervalMs: 0,
  });

  /** The window before the first entry goes in front; the conversation's facts stay those of the newer read (KD-2). */
  async function readEarlier(): Promise<void> {
    const before = get().view;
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
    const { view } = get();
    if (view === null) return;
    set({
      view: joinWindowMarks(
        {
          ...view,
          hasOlder: page.hasOlder,
          entries: [...page.entries, ...view.entries],
        },
        [page],
      ),
    });
  }

  /** The window that ends at `seq` and the page after it replace the entries in one change (KD-4). */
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
    set({
      view: joinWindowMarks(
        { ...feedViewOf(newer), hasOlder: older.hasOlder, entries },
        [older],
      ),
      lastSeq: Math.max(seq, entries.at(-1)?.seq ?? seq),
      earlierFailed: false,
      refreshFailed: false,
    });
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
        if (error.code === 'AGENT_NOT_FOUND' && source.kind === 'agent')
          set({ loadError: 'not_found' });
        // The decision is gone, perhaps with its conversation: the re-read tells which.
        if (error.code === 'DECISION_NOT_FOUND') await reads.request();
      }
      // The screen is behind the server: the re-read puts the reason in the field's place.
      if (
        isApiRequestError(error) &&
        (error.code === TrainingErrorCode.TRAINER_NOT_ACCEPTING ||
          error.code === AppsErrorCodeSchema.enum.PLUGIN_OFF ||
          error.code === AppsErrorCodeSchema.enum.ACTION_UNAVAILABLE)
      )
        await reads.request();
      throw error;
    }
  }

  /** The stars of every entry read: the window from its first entry again, whose pages each report their own (KD-6). */
  async function rereadStars(): Promise<void> {
    const first = get().view?.entries[0];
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
    const { view } = get();
    if (view?.kind === 'thread')
      set({ view: joinWindowMarks({ ...view, starredSeqs: [] }, pages) });
  }

  type Accepted = Pick<OptimisticEntry, 'messageId' | 'first'>;

  /** The conversation has no task yet: this message would start its root (409 `START_REFUSED`, Flow 2). */
  function firstMessage(): boolean {
    if (source.kind !== 'thread') return false;
    const { view, optimistic } = get();
    const noTask = view === null || lacksTask(view);
    return noTask && !optimistic.some((entry) => entry.first);
  }

  /** The summaries of the uploaded tiles, in their order. */
  /** One request of a message: under `sendKey`, with the uploaded `files` in their order. */
  type Send = (
    sendKey: string,
    files: readonly ComposerFile[],
  ) => Promise<Accepted>;

  /** What `post` sends besides the text. */
  type Delivery = {
    sendKey: string;
    call: Send;
    tools: readonly MessageTool[];
    /** The message's tiles, all uploaded; on a refusal they go back to the composer with the text. */
    files: readonly ComposerFile[];
    quiet: boolean;
    /** The message's waiting tray entry, which its accepted entry replaces. */
    waitingId: string | null;
    pills: readonly Pill[];
    screen?: Screen | undefined;
    createsConversation: boolean;
  };

  /**
   * Sends text; once the server accepted it, puts the optimistic entry where KD-4 says — the tray or the feed, as the
   * conversation stood when the request went. The caller re-reads. A refused or lost request leaves no entry and keeps
   * the text, tiles and send key for the composer: the composer's next send repeats that key if its content is the
   * same. A quiet send leaves the composer's failure alone.
   */
  async function post(
    text: string,
    {
      sendKey,
      call,
      tools,
      files,
      quiet,
      waitingId,
      pills,
      screen,
      createsConversation,
    }: Delivery,
  ): Promise<void> {
    const where = firstMessage() ? 'first_message' : 'message';
    const place = goesToTray(get()) ? 'tray' : 'feed';
    let accepted: Accepted;
    try {
      accepted = await call(sendKey, files);
    } catch (error) {
      dropOptimistic(waitingId);
      if (!quiet)
        fail({
          text,
          files,
          sendKey,
          cause: error,
          where,
          tools,
          pills,
          screen,
          createsConversation,
        });
      throw error;
    }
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
    onActivity?.();
  }

  /** The composer's message did not go: `sendFailure` keeps what the composer gets back. */
  function fail({
    tools,
    where,
    createsConversation,
    ...failure
  }: Pick<SendFailure, 'sendKey' | 'cause'> &
    MessageContent & {
      where: 'first_message' | 'message';
      createsConversation: boolean;
      uploadFailed?: boolean;
    }): void {
    // A trainer's refusal names the agent being trained (trainer-continue MC-3), kept after its deletion.
    const name = get().view?.training?.agentName ?? undefined;
    const [record, ...others] = chosenRecords(tools);
    onNotSent?.(failure);
    set({
      startingCli: null,
      sendFailure: {
        uploadFailed: false,
        ...failure,
        conversationRemoved:
          createsConversation &&
          !get().optimistic.some((entry) => entry.waiting),
        tools,
        context: {
          // A message for the trainer is refused as its start (create-and-test MC-3).
          where: choosesTrainer(tools) ? 'test_run' : where,
          // A refused skill chip names its skill (plugins MC-8); a refusal of several records names none.
          ...(record !== undefined &&
            others.length === 0 && { kind: record.kind, name: record.name }),
          ...(name !== undefined && { name }),
        },
      },
    });
  }

  // The composer's sends in the order they were made (conversation-files KD-3): each goes once the server accepted or
  // refused the ones before it, without waiting for their re-read; never rejects.
  let outbox: Promise<unknown> = Promise.resolve();

  /**
   * A composer's message waits for its files and for the messages sent before it, then goes; while it waits it stands
   * in the tray (KD-3). The send key is taken at the press: that of the failed message when this one repeats
   * it unchanged, else new: the server drops a message under a key it has already taken.
   */
  function inOrder(
    text: string,
    call: Send,
    {
      tools,
      tiles,
      pills,
      screen,
      createsConversation,
    }: {
      tools: readonly MessageTool[];
      tiles: readonly ComposerFile[];
      pills: readonly Pill[];
      screen: Screen | undefined;
      createsConversation: boolean;
    },
  ): Promise<void> {
    const failed = get().sendFailure;
    const sendKey =
      failed !== null &&
      sameContent(failed, { text, tools, files: tiles, pills, screen })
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
    if (waits)
      logger.info('feed message waits', { ...ids, files: tiles.length });
    const asUploaded = tilesAsUploaded(tiles);
    const posted = (async () => {
      try {
        await Promise.all([ahead, ...tiles.map((tile) => tile.outcome)]);
      } catch (error) {
        // The upload's own failure is logged where it ended (composer-files); here the message is dropped.
        logger.warn('feed message not sent: upload failed', {
          ...ids,
          files: tiles.length,
        });
        dropOptimistic(waitingId);
        fail({
          text,
          files: asUploaded(),
          sendKey,
          cause: error,
          where: firstMessage() ? 'first_message' : 'message',
          tools,
          pills,
          screen,
          createsConversation,
          uploadFailed: true,
        });
        throw error;
      }
      await post(text, {
        sendKey,
        call,
        tools,
        files: asUploaded(),
        quiet: false,
        waitingId,
        pills,
        screen,
        createsConversation,
      });
    })();
    // A message that failed early still holds the ones after it until the ones before it are done (Invariant 2).
    outbox = Promise.allSettled([ahead, posted]);
    return posted.then(() => reads.request());
  }

  const sendCall = (
    text: string,
    sendKey: string,
    tools: readonly MessageTool[],
    files: readonly ComposerFile[],
    { choice, pills = [], screen, cli }: SendOptions,
  ): Promise<SendMessageResponse> => {
    const project = projectId();
    const filesAndCli = {
      // Each tile is uploaded by now: the message waited for its files.
      ...(files.length > 0 && {
        files: summariesOf(files).map((summary) => summary.id),
      }),
      ...(cli?.choice !== undefined && { cli: cli.choice }),
    };
    return source.kind === 'thread'
      ? api.sendThreadMessage(source.threadId, text, sendKey, {
          ...(tools.length > 0 && { tools: tools.map(toToolChoice) }),
          // Only the message that starts the conversation may carry a choice.
          ...(firstMessage() && choice),
          ...filesAndCli,
          ...(pills.length > 0 && { mentions: pills.map((pill) => pill.ref) }),
          ...(screen !== undefined && { screen }),
          ...(project !== undefined && { projectId: project }),
          ...(cli?.start !== undefined && { agentId: cli.start.id }),
        })
      : api.sendAgentMessage(source.agentId, text, sendKey, filesAndCli);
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

  /** An agent's chat is a conversation of its own, whose delayed messages the server keeps by the agent's id. */
  const conversationId =
    source.kind === 'thread' ? source.threadId : source.agentId;

  function threadOnly(name: string): string {
    if (source.kind !== 'thread')
      throw new Error(`${name} is a conversation command`);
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

  function agentOnly(name: string): string {
    if (source.kind !== 'agent') throw new Error(`${name} is an agent command`);
    return source.agentId;
  }

  return Object.assign(store, {
    announcer,
    load: () => reads.request(),
    loadEarlier: () => inQueue(readEarlier),
    openAt: (seq: number) => inQueue(() => readAround(seq)),
    applyDelta: (part: LiveDelta) => {
      const draft = applyDraftPart(get().draft, { ...part, at: Date.now() });
      if (draft !== get().draft) set({ draft });
    },
    send: (text: string, options: SendOptions = {}) => {
      // Only a conversation's message carries tools and the open material; a trainer's never does.
      const { tools = [], screen } =
        source.kind === 'thread' && get().view?.training?.isRoot !== true
          ? options
          : {};
      const call: Send = async (sendKey, files) => {
        // A refusal of a message with records is logged by `command` with `recordIds` and its code.
        const extra = recordFields(tools);
        if (options.cli !== undefined) await preparePlace(options.cli, files);
        const { messageId } = await command(
          'send',
          () => sendCall(text, sendKey, tools, files, { ...options, screen }),
          extra,
        );
        if (chosenRecords(tools).length > 0)
          logger.info('feed command send done', {
            ...ids,
            ...extra,
            outcome: 'accepted',
          });
        // A null `messageId` is the conversation's first message: it becomes the task.
        return { messageId, first: messageId === null };
      };
      if (options.cli?.start !== undefined)
        set({ startingCli: options.cli.start.cli });
      // A card's button sends at once, out of the composer's order, under a key of its own (create-and-test KD-4).
      if (options.quiet === true)
        return post(text, {
          sendKey: crypto.randomUUID(),
          call,
          tools,
          files: [],
          quiet: true,
          waitingId: null,
          pills: [],
          createsConversation: false,
        }).then(() => reads.request());
      return inOrder(text, call, {
        tools,
        tiles: options.files ?? [],
        pills: options.pills ?? [],
        screen,
        createsConversation: options.createsConversation ?? false,
      });
    },
    chooseModel: async (choice: ModelChoice) => {
      const threadId = source.kind === 'thread' ? source.threadId : null;
      if (threadId === null)
        throw new Error('chooseModel is a conversation command');
      await command('model', () => api.setThreadModel(threadId, choice), {
        model: choice.model,
        reasoning: choice.reasoning,
      });
      await reads.request();
    },
    setStar: async (seq: number, starred: boolean) => {
      if (source.kind !== 'thread')
        throw new Error('setStar is a conversation command');
      const { threadId } = source;
      await command(
        starred ? 'star' : 'unstar',
        () =>
          starred
            ? api.starMessage(threadId, seq)
            : api.unstarMessage(threadId, seq),
        { seq: `${seq}` },
      );
      const { view } = get();
      if (view?.kind === 'thread')
        set({
          view: {
            ...view,
            starredSeqs: starred
              ? [...view.starredSeqs, seq]
              : view.starredSeqs.filter((other) => other !== seq),
          },
        });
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
      const { refusal } = await rereadCommand(
        'send delayed',
        () => api.sendDelayed(conversationId, delayedId),
        { delayedId },
      );
      return refusal;
    },
    deleteDelayed: async (delayedId: string) => {
      await rereadCommand(
        'delete delayed',
        () => api.deleteDelayed(conversationId, delayedId),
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
      if (source.kind !== 'thread')
        throw new Error('retry is a conversation command');
      const { threadId } = source;
      await command('retry', () => api.retryThread(threadId));
      await reads.request();
    },
    compact: async () => {
      const threadId = threadOnly('compact');
      try {
        await command('compact', () => api.compactThread(threadId));
      } catch (error) {
        if (
          !isApiRequestError(error) ||
          error.code !== ThreadsErrorCodeSchema.enum.COMPACT_NOT_AVAILABLE
        )
          throw error;
        await reads.request();
        return;
      }
      set({ compacting: true });
      await reads.request();
    },
    interrupt: async () => {
      set({ stopping: true });
      try {
        await command('interrupt', interruptCall);
      } catch (error) {
        set({ stopping: false });
        throw error;
      }
      await reads.request();
    },
    decide: async (decisionId: string, decision: DecisionRequest) => {
      await command('decide', () => api.decide(decisionId, decision), {
        decisionId,
      });
      await reads.request();
    },
    stop: async () => {
      // A conversation stops its root, whose id is the conversation's (a training's "Stop", self-learning KD-3).
      const agentId =
        source.kind === 'thread' ? source.threadId : source.agentId;
      await command('stop', () => api.stopAgent(agentId));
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
    dispose: () => reads.cancel(),
  });
}
