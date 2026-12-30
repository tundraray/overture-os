import type {
  AttentionCounts,
  ConversationState,
  ThreadListItem,
  ThreadListResponse,
} from '@overture-os/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';

import { describeApiError } from './api-request';
import { createCoalescedRunner } from './coalesced-runner';
import type { LiveStore } from './live-store';
import type { ThreadsApiClient } from './threads-api-client';

/** attention-push KD-4: the centre re-reads by live changes no more than once a second. */
const REREAD_INTERVAL_MS = 1000;

export type NotificationCentreState = {
  /** The first read: `loading` until it answers, `error` while none has succeeded. */
  status: 'loading' | 'ready' | 'error';
  /** The loaded rows, by group and newest event first, as the API orders them. */
  threads: ThreadListItem[];
  /** The groups' counts of the last read; `null` until one succeeded. */
  counts: AttentionCounts | null;
  /** The state of the assistant's conversation of the last read; `null` — read, idle, not begun or not read yet. */
  assistant: ConversationState | null;
  nextCursor: string | null;
  /** How many pages are loaded: a re-read reads as many from the start. */
  pages: number;
  loadingMore: boolean;
  loadMoreFailed: boolean;
  /** «Mark all as read» is under way. */
  marking: boolean;
};

export type NotificationCentreStore = StoreApi<NotificationCentreState> & {
  /**
   * Reads the centre now and again on every `ready` of the stream and on any conversation's state, summary or deletion
   * (KD-4). One shell piece calls it while the shell is mounted, so the reads are never doubled; the returned function
   * stops them.
   */
  follow: () => () => void;
  /** Re-reads the loaded pages after a change in the shell. */
  refresh: () => void;
  /** Reads the next page after the loaded ones. */
  loadMore: () => Promise<void>;
  /** After a failed first read: back to `loading` and reads again. */
  retry: () => void;
  /** PUT /api/threads/seen, then the centre read again; `false` — the mark failed and the rows stay (DC-7). */
  markAllSeen: () => Promise<boolean>;
};

type NotificationCentreInput = {
  api: Pick<ThreadsApiClient, 'listThreads' | 'markAllSeen'>;
  live: Pick<LiveStore, 'onChange' | 'onReady'>;
  logger: Record<
    'warn' | 'error',
    (message: string, fields: Record<string, unknown>) => void
  >;
};

/** The sum of the groups' counts: the number on the bell; `null` before the first read. */
export function attentionTotal(counts: AttentionCounts | null): number | null {
  return counts === null
    ? null
    : counts.waitingForYou + counts.newAnswer + counts.failed;
}

/** A page of the centre: the API answers `counts` with `filter=attention`. */
function centrePage(page: ThreadListResponse): {
  threads: ThreadListItem[];
  counts: AttentionCounts;
  assistant: ConversationState | null;
  nextCursor: string | null;
} {
  if (page.counts === null)
    throw new Error('The notification centre page came without counts');
  return {
    threads: page.threads,
    counts: page.counts,
    assistant: page.assistant,
    nextCursor: page.nextCursor,
  };
}

/**
 * attention-push KD-4: the one read of the notification centre that the bell and the screen show, so the bell's number
 * is always the sum of the screen's groups. A failed re-read keeps the rows and logs; a failed first read shows Error.
 */
export function createNotificationCentreStore({
  api,
  live,
  logger,
}: NotificationCentreInput): NotificationCentreStore {
  const store = createStore<NotificationCentreState>()(() => ({
    status: 'loading',
    threads: [],
    counts: null,
    assistant: null,
    nextCursor: null,
    pages: 1,
    loadingMore: false,
    loadMoreFailed: false,
    marking: false,
  }));

  /** As many pages as are loaded, from the start; resolves in every case. */
  const readLoaded = async (): Promise<void> => {
    const wanted = store.getState().pages;
    try {
      let page = centrePage(await api.listThreads({ filter: 'attention' }));
      const threads = [...page.threads];
      let pages = 1;
      while (pages < wanted && page.nextCursor !== null) {
        page = centrePage(
          await api.listThreads({
            filter: 'attention',
            cursor: page.nextCursor,
          }),
        );
        threads.push(...page.threads);
        pages += 1;
      }
      // A "Load more" that finished meanwhile added a page this read did not take: read again rather than drop it.
      if (store.getState().pages > wanted) {
        read();
        return;
      }
      store.setState({
        status: 'ready',
        threads,
        counts: page.counts,
        assistant: page.assistant,
        nextCursor: page.nextCursor,
        pages,
        loadMoreFailed: false,
      });
    } catch (error) {
      logger.warn('notification centre read failed', {
        pages: wanted,
        ...describeApiError(error),
      });
      if (store.getState().status !== 'ready')
        store.setState({ status: 'error' });
    }
  };

  const runner = createCoalescedRunner(readLoaded, {
    minIntervalMs: REREAD_INTERVAL_MS,
  });
  const read = (): void => {
    void runner.request();
  };

  const follow = (): (() => void) => {
    const stopChanges = live.onChange(
      { kinds: ['state', 'summary', 'deleted'] },
      read,
    );
    const stopReady = live.onReady(read);
    read();
    return () => {
      stopChanges();
      stopReady();
      runner.cancel();
    };
  };

  const loadMore = async (): Promise<void> => {
    const { nextCursor, loadingMore, threads, pages } = store.getState();
    if (nextCursor === null || loadingMore) return;
    store.setState({ loadingMore: true, loadMoreFailed: false });
    try {
      const page = centrePage(
        await api.listThreads({ filter: 'attention', cursor: nextCursor }),
      );
      // A re-read replaced the rows meanwhile: this page may repeat them, so the next re-read reads it with the rest.
      if (store.getState().threads !== threads) {
        store.setState({ loadingMore: false, pages: pages + 1 });
        read();
        return;
      }
      store.setState({
        threads: [...threads, ...page.threads],
        counts: page.counts,
        assistant: page.assistant,
        nextCursor: page.nextCursor,
        pages: pages + 1,
        loadingMore: false,
      });
    } catch (error) {
      logger.warn('notification centre page read failed', {
        pages,
        ...describeApiError(error),
      });
      store.setState({ loadingMore: false, loadMoreFailed: true });
    }
  };

  const retry = (): void => {
    store.setState({ status: 'loading' });
    read();
  };

  const markAllSeen = async (): Promise<boolean> => {
    store.setState({ marking: true });
    try {
      await api.markAllSeen();
    } catch (error) {
      logger.error('mark all seen failed', describeApiError(error));
      store.setState({ marking: false });
      return false;
    }
    await runner.request();
    store.setState({ marking: false });
    return true;
  };

  return Object.assign(store, {
    follow,
    refresh: read,
    loadMore,
    retry,
    markAllSeen,
  });
}
