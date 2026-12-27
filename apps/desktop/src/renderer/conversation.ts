import {
  applyDraftPart,
  createCoalescedRunner,
  createThreadFeed,
  draftAfterRead,
  readToEnd,
  startThread,
  type Draft,
} from '@overture-os/client';
import type {
  ConversationView,
  ThreadSummary,
  SendThreadMessageRequest,
  LiveEvent,
} from '@overture-os/contracts';

export type Feed = {
  view: ConversationView | null;
  draft: Draft | null;
  error:
    | 'shell.notice.loadError.title'
    | 'shell.thread.deleted'
    | 'chat.connectFailed'
    | 'chat.loadEarlierFailed'
    | null;
};

export const emptyFeed: Feed = { view: null, draft: null, error: null };

export function createConversation(
  initial: ThreadSummary | null,
  publish: (feed: Feed) => void,
  identify: (thread: ThreadSummary) => void,
  reloadHistory: () => Promise<void>,
) {
  const api = window.desktop;
  let thread = initial;
  let saved = thread !== null;
  let active = false;
  let closed = false;
  let failed: { payload: string; sendKey: string } | null = null;
  let feed = emptyFeed;

  function patch(changes: Partial<Feed>) {
    feed = { ...feed, ...changes };
    publish(feed);
  }
  const reads = createCoalescedRunner(
    async () => {
      if (!thread) return;
      const { id } = thread;
      const { draft: draftAtStart, view } = feed;
      try {
        const { page, pages, added } = await readToEnd(
          (query) => api.getConversation(id, query),
          view?.entries.at(-1)?.seq ?? null,
        );
        if (closed) return;
        const previous = feed.view;
        patch({
          view: {
            ...page,
            starredSeqs: [
              ...(previous?.starredSeqs ?? []),
              ...pages.flatMap((part) => part.starredSeqs),
            ],
            entries: [...(previous?.entries ?? []), ...added],
            hasOlder: previous?.hasOlder ?? page.hasOlder,
          },
          draft: draftAfterRead({
            draftAtStart,
            draft: feed.draft,
            added,
            status: page.chat.status,
          }),
          error: null,
        });
        if (
          thread.title !== page.thread.title ||
          thread.archivedAt !== page.thread.archivedAt
        ) {
          thread = page.thread;
          identify(thread);
        }
      } catch {
        patch({ error: 'shell.notice.loadError.title' });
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
      deleted: () =>
        patch({
          error: 'shell.thread.deleted',
          view: null,
          draft: null,
        }),
    });
    return (id: string, event: LiveEvent) => {
      if (id === threadId) accept(event);
    };
  }
  let receive = initial ? receiver(initial.id) : null;
  async function watch(id: string) {
    if (active) await api.watch(id);
  }
  function connect() {
    if (thread)
      void watch(thread.id).catch(() => {
        if (active) patch({ error: 'chat.connectFailed' });
      });
  }
  function activate() {
    active = true;
    const unsubscribe = api.onEvent((id, event) => receive?.(id, event));
    connect();
    return () => {
      active = false;
      unsubscribe();
      // The subscription starts before startThread resolves with the new conversation.
      if (receive) void api.unwatch();
    };
  }

  async function earlier() {
    const first = feed.view?.entries[0];
    if (!thread || !first) return;
    try {
      const older = await api.getConversation(thread.id, {
        beforeSeq: first.seq,
      });
      if (feed.view)
        patch({
          view: {
            ...feed.view,
            hasOlder: older.hasOlder,
            starredSeqs: [...older.starredSeqs, ...feed.view.starredSeqs],
            entries: [...older.entries, ...feed.view.entries],
          },
          error: null,
        });
    } catch {
      patch({ error: 'chat.loadEarlierFailed' });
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
  return {
    activate,
    connect,
    reconcile,
    send,
    earlier,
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
