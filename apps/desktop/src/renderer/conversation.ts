import {
  applyDraftPart,
  createCoalescedRunner,
  createSeenMarker,
  createThreadFeed,
  draftAfterRead,
  reasoningTimesAfterRead,
  type ReasoningTime,
  readOpenToolEntries,
  readToEnd,
  startThread,
  threadRefusal,
  windowMarks,
  type Draft,
} from '@overture-os/client';
import type {
  ConversationView,
  ThreadSummary,
  SendThreadMessageRequest,
  LiveEvent,
  DecisionRequest,
  HistoryQuery,
} from '@overture-os/contracts';

export type Feed = {
  view: ConversationView | null;
  draft: Draft | null;
  reasoningTimes: ReadonlyMap<number, ReasoningTime>;
  error:
    | 'shell.notice.loadError.title'
    | 'chat.connectFailed'
    | 'chat.loadEarlierFailed'
    | null;
};

export const emptyFeed: Feed = {
  view: null,
  draft: null,
  error: null,
  reasoningTimes: new Map(),
};

export function createConversation(
  initial: ThreadSummary | null,
  publish: (feed: Feed) => void,
  identify: (thread: ThreadSummary) => void,
  deleted: (id: string) => void,
  reloadHistory: () => Promise<void>,
) {
  const api = window.desktop;
  let thread = initial;
  let saved = thread !== null;
  let active = false;
  // The reserved id is known before the first send puts the conversation in history.
  let subscriptionId = initial?.id ?? null;
  let seen: ReturnType<typeof createSeenMarker> | null = null;
  let closed = false;
  let failed: { payload: string; sendKey: string } | null = null;
  let feed = emptyFeed;

  function patch(changes: Partial<Feed>) {
    feed = { ...feed, ...changes };
    publish(feed);
  }
  function missing(id: string) {
    deleted(id);
    void reloadHistory();
  }
  const reads = createCoalescedRunner(
    async () => {
      if (!thread) return;
      const { id } = thread;
      const marker = seen;
      const { draft: draftAtStart, view } = feed;
      try {
        const readPage = (query: HistoryQuery) =>
          api.getConversation(id, query);
        const { page, pages, added, lastSeq } = await readToEnd(
          readPage,
          view?.entries.at(-1)?.seq ?? null,
        );
        const updated = await readOpenToolEntries(
          readPage,
          view?.entries ?? [],
        );
        if (closed) return;
        const previous = feed.view;
        patch({
          view: {
            ...page,
            ...windowMarks(previous ?? page, pages),
            entries: [
              ...(previous?.entries ?? []).map(
                (entry) => updated.get(entry.seq) ?? entry,
              ),
              ...added,
            ],
            hasOlder: previous?.hasOlder ?? page.hasOlder,
          },
          reasoningTimes: reasoningTimesAfterRead({
            times: feed.reasoningTimes,
            draft: feed.draft,
            added,
            now: Date.now(),
          }),
          draft: draftAfterRead({
            draftAtStart,
            draft: feed.draft,
            added,
            status: page.chat.status,
          }),
          error: null,
        });
        if (marker === seen) marker?.observe(lastSeq, page.seenThroughSeq);
        if (
          thread.title !== page.thread.title ||
          thread.archivedAt !== page.thread.archivedAt
        ) {
          thread = page.thread;
          identify(thread);
        }
      } catch (error) {
        if (saved && threadRefusal(error)?.code === 'THREAD_NOT_FOUND')
          missing(id);
        else patch({ error: 'shell.notice.loadError.title' });
      }
    },
    { minIntervalMs: 0 },
  );

  function receiver(threadId: string) {
    const accept = createThreadFeed(threadId, {
      hasHistory: () => saved,
      load: reads.request,
      applyDelta: (delta) =>
        patch({
          draft: applyDraftPart(feed.draft, { ...delta, at: Date.now() }),
        }),
      deleted: () => deleted(threadId),
    });
    return (id: string | null, event: LiveEvent) => {
      if (id === threadId) accept(event);
    };
  }
  let receive = initial ? receiver(initial.id) : null;
  async function watch() {
    if (!active) return;
    if (subscriptionId !== null) {
      seen ??= createSeenMarker({
        threadId: subscriptionId,
        api: {
          markSeen: async (threadId, throughSeq) => {
            await api.markSeen(threadId, throughSeq);
            void reloadHistory();
          },
        },
      });
    }
    await api.watch(subscriptionId);
  }
  function connect() {
    void watch().catch(() => {
      if (active) patch({ error: 'chat.connectFailed' });
    });
  }
  function activate() {
    active = true;
    const unsubscribe = api.onEvent((id, event) => receive?.(id, event));
    connect();
    return () => {
      active = false;
      seen?.cancel();
      seen = null;
      unsubscribe();
      void api.unwatch(subscriptionId);
    };
  }

  let loadingEarlier = false;
  async function earlier() {
    const first = feed.view?.entries[0];
    if (!thread || !first || loadingEarlier) return;
    loadingEarlier = true;
    try {
      const older = await api.getConversation(thread.id, {
        beforeSeq: first.seq,
      });
      if (feed.view)
        patch({
          view: {
            ...feed.view,
            hasOlder: older.hasOlder,
            ...windowMarks(feed.view, [older]),
            entries: [...older.entries, ...feed.view.entries],
          },
          error: null,
        });
    } catch {
      patch({ error: 'chat.loadEarlierFailed' });
    } finally {
      loadingEarlier = false;
    }
  }

  // The list contains the reserved id only once the server accepted the first message.
  function reconcile(threads: readonly ThreadSummary[]) {
    if (saved || !thread || !failed) return;
    const id = thread.id;
    const accepted = threads.find((row) => row.id === id);
    if (!accepted) return;
    const { payload } = failed;
    failed = null;
    saved = true;
    thread = accepted;
    identify(accepted);
    void reads.request();
    return payload;
  }

  async function send(message: Omit<SendThreadMessageRequest, 'sendKey'>) {
    const { text, ...fields } = message;
    const payload = JSON.stringify(message);
    const sendKey =
      failed?.payload === payload ? failed.sendKey : crypto.randomUUID();
    try {
      if (!thread) {
        thread = await startThread({
          api,
          markReady: (id) => {
            if (active) void api.unwatch(subscriptionId);
            subscriptionId = id;
            receive = receiver(id);
          },
          watch,
        });
      }
      if (closed) return;
      const first = !saved;
      await api.sendThreadMessage(thread.id, text, sendKey, fields);
      failed = null;
      if (first) void reloadHistory();
      if (closed) return;
      saved = true;
      if (first) identify(thread);
      await reads.request();
    } catch (error) {
      failed = { payload, sendKey };
      throw error;
    }
  }

  async function change(operation: () => Promise<unknown>) {
    try {
      await operation();
    } catch (error) {
      const code = threadRefusal(error)?.code;
      if (code === 'COMPACT_NOT_AVAILABLE') {
        await reads.request();
        return;
      }
      if (code === 'THREAD_NOT_FOUND' && thread) missing(thread.id);
      if (
        code === 'TRAINER_NOT_ACCEPTING' ||
        code === 'RETRY_NOT_AVAILABLE' ||
        code === 'DECISION_NOT_FOUND'
      ) {
        await reads.request();
      }
      throw error;
    }
    await reads.request();
  }

  async function reread<T>(operation: () => Promise<T>) {
    try {
      return await operation();
    } finally {
      await reads.request();
    }
  }

  return {
    isGranted: ({ server, tool }: Parameters<typeof api.revokeTool>[1]) =>
      feed.view?.grantedTools.some(
        (row) => row.server === server && row.tool === tool,
      ) ?? false,
    revokeTool: (...args: Parameters<typeof api.revokeTool>) =>
      reread(() => api.revokeTool(...args)),
    delay: (...args: Parameters<typeof api.delayMessage>) =>
      reread(() => api.delayMessage(...args)),
    sendDelayed: (id: string, row: string) =>
      reread(() => api.sendDelayed(id, row)),
    deleteDelayed: (id: string, row: string) =>
      reread(() => api.deleteDelayed(id, row)),
    activate,
    connect,
    reconcile,
    send,
    earlier,
    compact: (id: string) => change(() => api.compactThread(id)),
    retry: (id: string) => change(() => api.retryThread(id)),
    decide: (id: string, answer: DecisionRequest) =>
      change(() => api.decide(id, answer)),
    setStar: async (seq: number, text: string, starred: boolean) => {
      if (!thread) return;
      if (starred) await api.starMessage(thread.id, seq);
      else await api.unstarMessage(thread.id, seq);
      const { view } = feed;
      if (!view) return;
      // Favourites belong to the exact prompt text, including its other occurrences.
      const marked = new Set(view.starredSeqs);
      for (const entry of view.entries) {
        if (entry.kind !== 'task' && entry.kind !== 'user_message') continue;
        if (entry.content.text !== text) continue;
        if (starred) marked.add(entry.seq);
        else marked.delete(entry.seq);
      }
      patch({ view: { ...view, starredSeqs: [...marked] } });
    },
    reload: reads.request,
    close: () => {
      closed = true;
      reads.cancel();
    },
  };
}
