import type { NotificationLevel, RecordKind } from '@overture-os/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ComposerFile, SeedTarget } from './composer-seed';

export type HistoryStatus =
  'loading' | 'ready' | 'not_found' | 'load_failed' | 'deleted';

/** What the sender knows of a refused message that the refusal does not say. */
export type SendContext = {
  /** `test_run` — a message for the trainer, refused as its start. */
  where: 'message' | 'first_message' | 'test_run';
  /** The kind and name of the only record chosen for the message; in a trainer's conversation, the trained agent's name. */
  kind?: RecordKind;
  name?: string;
};

/**
 * A message that did not go: its text and tiles, its send key — the next send from the composer repeats it
 * if the message is unchanged — and the refusal with what the sender knew of it; the composer words the
 * notice under the field in the interface language (`sendRefusalText`). A failed upload of a waiting message
 * has no notice of its own: the failed tile's line stands under the field (conversation-files KD-3).
 */
export type SendFailure = {
  text: string;
  /** The message's tiles as their uploads left them; the field gets them back with the text (conversation-files KD-1). */
  files: readonly ComposerFile[];
  uploadFailed: boolean;
  sendKey: string;
  cause: unknown;
  context: SendContext;
};

/**
 * The first message of a new conversation that did not go; `target` — the new chat it was written in, `threadId` — the
 * conversation created for it and removed.
 */
export type NewThreadSendFailure = SendFailure & {
  target: SeedTarget;
  threadId?: string;
};

/**
 * Shell facts the assistant-ui runtime does not keep (or swallows). The store never mirrors
 * runtime data: thread list, titles, messages, isRunning and the current thread live there.
 */
export type ShellStatusState = {
  /** History load status per thread body, keyed by remoteId. */
  history: Readonly<Record<string, HistoryStatus>>;
  /** The last `list({ after })` call failed. */
  loadMoreFailed: boolean;
  /** A title poll is running for the thread, keyed by remoteId. */
  titleWaiting: Readonly<Record<string, true>>;
  /** Local activity time (ms since epoch) of a thread list item, keyed by item id. */
  activityAt: Readonly<Record<string, number>>;
  /**
   * The first message of a new conversation was not accepted and the empty conversation was removed:
   * the new conversation's composer shows this failure until the next send.
   */
  newThreadSendFailure: NewThreadSendFailure | null;
  /**
   * A conversation's notification level saved from this tab, keyed by remoteId, with the level its row was listed
   * with at the save (live-feed KD-7): the row shows the saved level until the list reads the row anew.
   */
  savedLevels: Readonly<Record<string, SavedLevel>>;
  /** The new chat each conversation created in this tab was started in, until the conversation opens at its own address. */
  startedFrom: Readonly<Record<string, SeedTarget>>;
  /** The new chat whose first message is creating the conversation of a list item, keyed by item id. */
  creatingFrom: Readonly<Record<string, SeedTarget>>;
  /** The projects that answered "not found" or left the user's list, until they are listed or read again. */
  closedProjects: Readonly<Record<string, true>>;
  /** The project of every conversation the user has read or listed, keyed by remoteId; `null` — outside projects. */
  projectOf: Readonly<Record<string, string | null>>;
  /** A conversation deleted while open stays so: a later answer about it changes nothing. */
  setHistory: (remoteId: string, status: HistoryStatus) => void;
  setLoadMoreFailed: (failed: boolean) => void;
  setTitleWaiting: (remoteId: string, waiting: boolean) => void;
  bumpActivity: (itemId: string, at: number) => void;
  forgetThread: (remoteId: string) => void;
  setNewThreadSendFailure: (failure: NewThreadSendFailure | null) => void;
  saveLevel: (remoteId: string, saved: SavedLevel) => void;
  setStartedFrom: (remoteId: string, target: SeedTarget | null) => void;
  setCreatingFrom: (itemId: string, target: SeedTarget | null) => void;
  setProjectClosed: (projectId: string, closed: boolean) => void;
  noteProjects: (
    threads: readonly { id: string; projectId: string | null }[],
  ) => void;
};

/** What tells the user's open conversations and projects from the closed ones. */
export type AccessState = Pick<
  ShellStatusState,
  'history' | 'projectOf' | 'closedProjects'
>;

/** Whether the user still sees the project. */
export const isProjectShown = (
  { closedProjects }: Pick<ShellStatusState, 'closedProjects'>,
  projectId: string,
): boolean => !(projectId in closedProjects);

/** The conversation's history status as the user may see it: a closed project closes its conversations. */
export const historyStatusOf = (
  status: AccessState,
  threadId: string,
): HistoryStatus | undefined => {
  const projectId = status.projectOf[threadId] ?? null;
  return projectId === null || isProjectShown(status, projectId)
    ? status.history[threadId]
    : 'not_found';
};

/** Whether the user still sees the conversation: any place that names it or shows its content asks this. */
export const isConversationShown = (
  status: AccessState,
  threadId: string,
): boolean => {
  const history = historyStatusOf(status, threadId);
  return history !== 'not_found' && history !== 'deleted';
};

/** Whether a row of the history or of a search stays: its conversation and its project are both shown. */
export const isRowShown = (
  status: AccessState,
  { threadId, projectId }: { threadId?: string; projectId: string | null },
): boolean =>
  (threadId === undefined || isConversationShown(status, threadId)) &&
  (projectId === null || isProjectShown(status, projectId));

/** Whether the first message of another new chat is creating the list item's conversation: a message of `target` would go there. */
export const isThreadTaken = (
  { creatingFrom }: Pick<ShellStatusState, 'creatingFrom'>,
  itemId: string,
  target: SeedTarget,
): boolean => (creatingFrom[itemId] ?? target) !== target;

export type SavedLevel = {
  level: NotificationLevel | null;
  listed: NotificationLevel | null;
};

/** The row's level: the saved one while the list still shows what it showed at the save, else the listed one. */
export const rowLevel = (
  listed: NotificationLevel | null,
  saved: SavedLevel | undefined,
): NotificationLevel | null =>
  saved !== undefined && saved.listed === listed ? saved.level : listed;

export type ShellStatusStore = StoreApi<ShellStatusState>;

const without = <T>(
  record: Readonly<Record<string, T>>,
  key: string,
): Readonly<Record<string, T>> => {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
};

export function createShellStatusStore(): ShellStatusStore {
  return createStore<ShellStatusState>()((set) => ({
    history: {},
    loadMoreFailed: false,
    titleWaiting: {},
    activityAt: {},
    newThreadSendFailure: null,
    savedLevels: {},
    startedFrom: {},
    creatingFrom: {},
    closedProjects: {},
    projectOf: {},
    setHistory: (remoteId, status) =>
      set((state) =>
        state.history[remoteId] === status ||
        state.history[remoteId] === 'deleted'
          ? state
          : { history: { ...state.history, [remoteId]: status } },
      ),
    setLoadMoreFailed: (failed) =>
      set((state) =>
        state.loadMoreFailed === failed ? state : { loadMoreFailed: failed },
      ),
    setTitleWaiting: (remoteId, waiting) =>
      set((state) => {
        if ((state.titleWaiting[remoteId] === true) === waiting) return state;
        return {
          titleWaiting: waiting
            ? { ...state.titleWaiting, [remoteId]: true }
            : without(state.titleWaiting, remoteId),
        };
      }),
    bumpActivity: (itemId, at) =>
      set((state) => ({ activityAt: { ...state.activityAt, [itemId]: at } })),
    // Items loaded from the list use remoteId as their id, so activityAt is cleared by the same key.
    forgetThread: (remoteId) =>
      set((state) => ({
        history: without(state.history, remoteId),
        titleWaiting: without(state.titleWaiting, remoteId),
        activityAt: without(state.activityAt, remoteId),
        savedLevels: without(state.savedLevels, remoteId),
        startedFrom: without(state.startedFrom, remoteId),
      })),
    setNewThreadSendFailure: (failure) =>
      set({ newThreadSendFailure: failure }),
    saveLevel: (remoteId, saved) =>
      set((state) => ({
        savedLevels: { ...state.savedLevels, [remoteId]: saved },
      })),
    setStartedFrom: (remoteId, target) =>
      set((state) => ({
        startedFrom:
          target === null
            ? without(state.startedFrom, remoteId)
            : { ...state.startedFrom, [remoteId]: target },
      })),
    setCreatingFrom: (itemId, target) =>
      set((state) => ({
        creatingFrom:
          target === null
            ? without(state.creatingFrom, itemId)
            : { ...state.creatingFrom, [itemId]: target },
      })),
    setProjectClosed: (projectId, closed) =>
      set((state) =>
        isProjectShown(state, projectId) === !closed
          ? state
          : {
              closedProjects: closed
                ? { ...state.closedProjects, [projectId]: true }
                : without(state.closedProjects, projectId),
            },
      ),
    noteProjects: (threads) =>
      set((state) => {
        const added = threads.filter(
          ({ id, projectId }) => state.projectOf[id] !== projectId,
        );
        return added.length === 0
          ? state
          : {
              projectOf: {
                ...state.projectOf,
                ...Object.fromEntries(
                  added.map(({ id, projectId }) => [id, projectId]),
                ),
              },
            };
      }),
  }));
}
