import {
  createHistoryPlacesStore,
  type HistoryPlacesStore,
  type PlaceFailure,
} from '@overture-os/client';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import type { ShellStatusStore } from '@/lib/shell/shell-status-store';
import type { logger as appLogger } from '@/lib/logger';

/** The list operations' notices: a renamed, deleted or archived conversation's, and the MC-6 failures above. */
type PlaceNotice =
  PlaceFailure | 'renameFailed' | 'deleted' | 'deleteFailed' | 'archiveFailed';

export type OperationNotifier = Record<PlaceNotice, () => void>;

export type PlacesStore = HistoryPlacesStore & {
  /**
   * The conversation operations the list's runtime shows at once (rename, delete, archive): each rejects on a
   * refusal, so the runtime rolls its change back, and the notice names the action.
   */
  rename: (threadId: string, title: string) => Promise<void>;
  /**
   * `cleanup` — the conversation was created for a first message the server did not accept: no notice, a failure is
   * only logged. `silent` — an action on the selected conversations reports its whole outcome once (read-marks KD-7).
   * A 404 counts as deleted (AC-16.3).
   */
  remove: (
    threadId: string,
    options: { cleanup: boolean; silent: boolean },
  ) => Promise<void>;
  /** Drops what this tab keeps of a conversation the server never had. */
  forget: (threadId: string) => void;
  /** The archive mark (history-organisation KD-2); `silent` as for `remove`. */
  setArchived: (
    threadId: string,
    options: { archived: boolean; silent: boolean },
  ) => Promise<void>;
};

export type CreatePlacesStoreInput = {
  api: Pick<
    ThreadsApiClient,
    | 'placeThread'
    | 'createSection'
    | 'renameSection'
    | 'deleteSection'
    | 'orderSections'
    | 'renameThread'
    | 'deleteThread'
    | 'setThreadArchived'
  >;
  notify: (notice: PlaceNotice) => void;
  logger: Pick<typeof appLogger, 'info' | 'warn' | 'error'>;
  /** A deleted conversation's statuses are forgotten. */
  status: ShellStatusStore;
  /** A deleted conversation's feed store is dropped. */
  feeds: { forget: (remoteId: string) => void };
};

export function createPlacesStore({
  api,
  notify,
  logger,
  status,
  feeds,
}: CreatePlacesStoreInput): PlacesStore {
  const store = createHistoryPlacesStore({
    api,
    notify,
    onSaved: (event, ids) => logger.info(`[web-shell] ${event} saved`, ids),
    onError: (event, ids, error) =>
      logger.error(`[web-shell] ${event} failed`, {
        ...ids,
        ...describeApiError(error),
      }),
  });

  const forget = (threadId: string): void => {
    feeds.forget(threadId);
    status.getState().forgetThread(threadId);
  };

  return Object.assign(store, {
    rename: async (threadId: string, title: string): Promise<void> => {
      try {
        await api.renameThread({ threadId, title });
      } catch (error) {
        logger.error('[web-shell] thread rename failed', {
          remoteId: threadId,
          ...describeApiError(error),
        });
        notify('renameFailed');
        throw error;
      }
    },
    remove: async (
      threadId: string,
      { cleanup, silent }: { cleanup: boolean; silent: boolean },
    ): Promise<void> => {
      try {
        await api.deleteThread(threadId);
      } catch (error) {
        // 404: the thread is already gone (AC-16.3) — the user's intent is fulfilled.
        if (!(isApiRequestError(error) && error.kind === 'not_found')) {
          if (cleanup) {
            // The row stays in the list; the user can delete it by hand.
            logger.warn('[web-shell] empty thread cleanup failed', {
              remoteId: threadId,
              ...describeApiError(error),
            });
          } else {
            logger.error('[web-shell] thread delete failed', {
              remoteId: threadId,
              ...describeApiError(error),
            });
            if (!silent) notify('deleteFailed');
          }
          throw error;
        }
      }
      forget(threadId);
      if (cleanup)
        logger.info('[web-shell] empty thread cleanup done', {
          remoteId: threadId,
          outcome: 'deleted',
        });
      else if (!silent) notify('deleted');
    },
    forget,
    setArchived: async (
      threadId: string,
      { archived, silent }: { archived: boolean; silent: boolean },
    ): Promise<void> => {
      try {
        await api.setThreadArchived(threadId, archived);
        logger.info('[web-shell] thread archive saved', { threadId, archived });
      } catch (error) {
        logger.error('[web-shell] thread archive failed', {
          threadId,
          archived,
          ...describeApiError(error),
        });
        if (!silent) notify('archiveFailed');
        throw error;
      }
    },
  });
}
