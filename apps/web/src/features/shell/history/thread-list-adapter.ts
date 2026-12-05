import type { RemoteThreadListAdapter } from '@assistant-ui/react';
import type { ThreadListResponse, ThreadSummary } from '@overture-os/contracts';
import { logger } from '@/lib/logger';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import type { ShellStatusStore } from '../shell-status-store';
import { createTitlePollStream } from './title-poller';
import type { PlaceFailure, PlacesStore } from './places-store';

// @assistant-ui/react re-exports the adapter type only; the metadata type is derived from it
// (@assistant-ui/core is a transitive dependency and is not imported directly).
type RemoteThreadMetadata = Awaited<
  ReturnType<RemoteThreadListAdapter['fetch']>
>;

/** The thread operations' notices, the MC-6 failures of a place and a section among them. */
export type OperationNotifier = Record<
  'renameFailed' | 'deleted' | 'deleteFailed' | 'archiveFailed' | PlaceFailure,
  () => void
>;

export type ThreadListAdapterDeps = {
  api: ThreadsApiClient;
  status: ShellStatusStore;
  notify: Pick<
    OperationNotifier,
    'renameFailed' | 'deleted' | 'deleteFailed' | 'archiveFailed'
  >;
  /** Page 1's pinned ones and sections go there, and the mark that a later page was loaded (KD-1). */
  places: Pick<PlacesStore, 'readFirstPage' | 'markNextPage'>;
  /** The conversations' feed stores: a deleted conversation's store is dropped. */
  feeds: { forget: (remoteId: string) => void };
};

/**
 * Only rows of `GET /api/threads` carry `state`, `answered` and `titleSetByHand`; a single thread read has none: no
 * mark, no answer, a model's title.
 */
type ReadThread = ThreadSummary | ThreadListResponse['threads'][number];

const customOf = (thread: ReadThread) => ({
  forkable: thread.forkable,
  /** `forkedFrom` without a source conversation: the history came from an export file (KD-7). */
  origin:
    thread.forkedFrom === null
      ? null
      : thread.forkedFrom.threadId === null
        ? 'import'
        : 'fork',
  state: 'state' in thread ? thread.state : null,
  /** The main agent has answered: the row may offer "Mark as unread" (read-marks KD-4). */
  answered: 'answered' in thread && thread.answered,
  /** The employee titled it by hand: the row offers no "Update title" (read-marks KD-5). */
  titleSetByHand: 'titleSetByHand' in thread && thread.titleSetByHand,
  notificationLevel: thread.notificationLevel,
  /** The archive mark (KD-2): the list hides a row that carries it. */
  archivedAt: thread.archivedAt,
});

const toRemoteMetadata = (thread: ReadThread): RemoteThreadMetadata => ({
  status: 'regular',
  remoteId: thread.id,
  title: thread.title ?? undefined,
  lastMessageAt: new Date(thread.updatedAt),
  custom: customOf(thread),
});

export type ThreadListAdapter = RemoteThreadListAdapter & {
  /**
   * The conversation was created for a first message the server did not accept: its coming delete is a
   * cleanup the employee did not ask for — no toast, a failure is only logged.
   */
  markEmpty: (remoteId: string) => void;
  /** The `custom` of a thread created in this tab: the library keeps only the remoteId of `initialize()`. */
  createdCustom: (remoteId: string) => ReturnType<typeof customOf> | undefined;
  /**
   * The next delete or archive of the conversation shows no notice of its own: an action on the selected conversations
   * reports its whole outcome once (read-marks KD-7).
   */
  quiet: (remoteId: string) => void;
};

export function createThreadListAdapter({
  api,
  status,
  notify,
  places,
  feeds,
}: ThreadListAdapterDeps): ThreadListAdapter {
  const empty = new Set<string>();
  const created = new Map<string, ReturnType<typeof customOf>>();
  const quiet = new Set<string>();

  return {
    markEmpty: (remoteId) => void empty.add(remoteId),
    createdCustom: (remoteId) => created.get(remoteId),
    quiet: (remoteId) => void quiet.add(remoteId),
    async list(params) {
      const isNextPage = params?.after !== undefined;
      try {
        const page = await api.listThreads(params?.after);
        if (isNextPage) {
          status.getState().setLoadMoreFailed(false);
          places.markNextPage();
          return {
            threads: page.threads.map(toRemoteMetadata),
            nextCursor: page.nextCursor ?? undefined,
          };
        }
        // The library holds the rows of all three groups; their order and the section names live in the places store.
        const pinned = page.pinned ?? [];
        const sections = page.sections ?? [];
        places.readFirstPage({ pinned, sections });
        return {
          threads: [
            ...pinned,
            ...sections.flatMap((section) => section.threads),
            ...page.threads,
          ].map(toRemoteMetadata),
          nextCursor: page.nextCursor ?? undefined,
        };
      } catch (error) {
        logger.error('[web-shell] thread list load failed', {
          nextPage: isNextPage,
          ...describeApiError(error),
        });
        if (isNextPage) status.getState().setLoadMoreFailed(true);
        throw error;
      }
    },
    async initialize() {
      const thread = await api.createThread();
      // A thread created in this tab has no stored history to load: mark it ready so the
      // main view never treats it as a route thread still waiting for history.
      status.getState().setHistory(thread.id, 'ready');
      created.set(thread.id, customOf(thread));
      return { remoteId: thread.id };
    },
    async fetch(threadId) {
      return toRemoteMetadata(await api.getThread(threadId));
    },
    async rename(remoteId, newTitle) {
      try {
        await api.renameThread({ threadId: remoteId, title: newTitle });
      } catch (error) {
        logger.error('[web-shell] thread rename failed', {
          remoteId,
          ...describeApiError(error),
        });
        notify.renameFailed();
        throw error;
      }
    },
    async delete(remoteId) {
      const cleanup = empty.delete(remoteId);
      const silent = quiet.delete(remoteId);
      try {
        await api.deleteThread(remoteId);
      } catch (error) {
        // 404: the thread is already gone (AC-16.3) — the user's intent is fulfilled.
        if (!(isApiRequestError(error) && error.kind === 'not_found')) {
          if (cleanup) {
            // The row stays in the list; the employee can delete it by hand.
            logger.warn('[web-shell] empty thread cleanup failed', {
              remoteId,
              ...describeApiError(error),
            });
          } else {
            logger.error('[web-shell] thread delete failed', {
              remoteId,
              ...describeApiError(error),
            });
            if (!silent) notify.deleteFailed();
          }
          throw error;
        }
      }
      feeds.forget(remoteId);
      status.getState().forgetThread(remoteId);
      if (cleanup)
        logger.info('[web-shell] empty thread cleanup done', {
          remoteId,
          outcome: 'deleted',
        });
      else if (!silent) notify.deleted();
    },
    // KD-2: the library's own archive leaves the open conversation (AC-06.2), so "Archive" updates the row's `custom`
    // with `archivedAt` and only that mark goes to the server; a refusal rejects and the library shows the row again.
    archive: () => Promise.reject(new Error('Archive is not supported')),
    async updateCustom(remoteId, custom) {
      const archived = typeof custom?.['archivedAt'] === 'string';
      const silent = quiet.delete(remoteId);
      try {
        await api.setThreadArchived(remoteId, archived);
        logger.info('[web-shell] thread archive saved', {
          threadId: remoteId,
          archived,
        });
      } catch (error) {
        logger.error('[web-shell] thread archive failed', {
          threadId: remoteId,
          archived,
          ...describeApiError(error),
        });
        if (!silent) notify.archiveFailed();
        throw error;
      }
    },
    // The library asks once, right after `initialize()` and before any answer, which the poll closes at
    // once; the conversation's runtime asks again after the first model answer (spike S-1, c).
    async generateTitle(remoteId, messages) {
      return createTitlePollStream({
        remoteId,
        messages,
        deps: { api, status },
      });
    },
  };
}
