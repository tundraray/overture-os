import { createStore, type StoreApi } from 'zustand/vanilla';

import type {
  Section,
  ThreadListItem,
  ThreadListSection,
  ThreadPlaceRequest,
} from '@overture-os/contracts';

import { describeApiError, isApiRequestError } from './api-request';
import { listPlaces, type ListPlaces } from './history-groups';
import {
  movedOrder,
  placed,
  placeFailure,
  type PlaceFailure,
} from './history-places';
import type { ShellStatusStore } from './shell-status-store';
import type { ThreadsApiClient } from './threads-api-client';

/** The list operations' notices: a renamed, deleted or archived conversation's, and the failures of its place and the sections. */
type PlaceNotice =
  PlaceFailure | 'renameFailed' | 'deleted' | 'deleteFailed' | 'archiveFailed';

export type OperationNotifier = Record<PlaceNotice, () => void>;

export type PlacesState = ListPlaces & {
  /**
   * A page after the first was loaded since page 1 was last read: a re-read of page 1 would drop it, so the list
   * re-reads only while this is false.
   */
  nextPageLoaded: boolean;
};

export type PlacesStore = StoreApi<PlacesState> & {
  /** Page 1 was read: its pinned ones and sections replace the store's, and no next page is loaded yet. */
  readFirstPage: (page: {
    pinned: readonly ThreadListItem[];
    sections: readonly ThreadListSection[];
  }) => void;
  markNextPage: () => void;
  /**
   * The actions below change the store only after the server's answer. A failure is logged, the store stays as it
   * was and the notice names the action; each resolves with whether it was saved and never rejects.
   */
  place: (threadId: string, request: ThreadPlaceRequest) => Promise<boolean>;
  /** Creates the section, then puts the conversation in it; resolves with whether the conversation is in it. */
  createSectionWith: (threadId: string, name: string) => Promise<boolean>;
  renameSection: (sectionId: string, name: string) => Promise<boolean>;
  /** Puts the section at index `to` of the new order: a step from its menu, or where a drag dropped it. */
  moveSection: (sectionId: string, to: number) => Promise<boolean>;
  deleteSection: (sectionId: string) => Promise<boolean>;
  /**
   * The conversation operations the list's runtime shows at once (rename, delete, archive): each rejects on a
   * refusal, so the runtime rolls its change back, and the notice names the action.
   */
  rename: (threadId: string, title: string) => Promise<void>;
  /**
   * `cleanup` — the conversation was created for a first message the server did not accept: no notice, a failure is
   * only logged. `silent` — an action on the selected conversations reports its whole outcome once.
   * A 404 counts as deleted.
   */
  remove: (
    threadId: string,
    options: { cleanup: boolean; silent: boolean },
  ) => Promise<void>;
  /** Drops what this tab keeps of a conversation the server never had. */
  forget: (threadId: string) => void;
  /** The archive mark; `silent` as for `remove`. */
  setArchived: (
    threadId: string,
    options: { archived: boolean; silent: boolean },
  ) => Promise<void>;
};

export type ListPlaceActions = Pick<
  PlacesStore,
  'place' | 'createSectionWith' | 'renameSection' | 'deleteSection'
> & {
  moveSection: (section: Section, to: number) => Promise<boolean>;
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
  logger: Record<
    'info' | 'warn' | 'error',
    (message: string, fields: Record<string, unknown>) => void
  >;
  /** A deleted conversation's statuses are forgotten. */
  status: ShellStatusStore;
  /** A deleted conversation's feed store is dropped. */
  feeds: { forget: (remoteId: string) => void };
};

/**
 * The places of the conversation list: the pinned ids and the sections of page 1, filled by the list adapter, and the
 * actions the menus, the drag and the palette call.
 */
export function createPlacesStore({
  api,
  notify,
  logger,
  status,
  feeds,
}: CreatePlacesStoreInput): PlacesStore {
  const store = createStore<PlacesState>()(() => ({
    pinned: [],
    sections: [],
    nextPageLoaded: false,
  }));

  const logSaved = (event: string, ids: Record<string, string>): void =>
    logger.info(`[web-shell] ${event} saved`, ids);

  const logFailed = (
    event: string,
    ids: Record<string, string>,
    error: unknown,
  ): void =>
    logger.error(`[web-shell] ${event} failed`, {
      ...ids,
      ...describeApiError(error),
    });

  /** Runs one request; on failure logs it, notifies and resolves `false`. */
  const run = async (
    event: string,
    ids: Record<string, string>,
    failure: PlaceFailure,
    request: () => Promise<void>,
  ): Promise<boolean> => {
    try {
      await request();
      logSaved(event, ids);
      return true;
    } catch (error) {
      logFailed(event, ids, error);
      notify(failure);
      return false;
    }
  };

  const place = (
    threadId: string,
    request: ThreadPlaceRequest,
  ): Promise<boolean> =>
    run(
      'thread place',
      {
        threadId,
        place: request.place,
        ...(request.place === 'section'
          ? { sectionId: request.sectionId }
          : {}),
      },
      placeFailure(store.getState(), threadId, request),
      async () => {
        await api.placeThread(threadId, request);
        store.setState((state) => placed(state, threadId, request));
      },
    );

  const forget = (threadId: string): void => {
    feeds.forget(threadId);
    status.getState().forgetThread(threadId);
  };

  return Object.assign(store, {
    readFirstPage: ({
      pinned,
      sections,
    }: {
      pinned: readonly ThreadListItem[];
      sections: readonly ThreadListSection[];
    }): void =>
      store.setState({
        ...listPlaces(pinned, sections),
        nextPageLoaded: false,
      }),
    markNextPage: (): void => store.setState({ nextPageLoaded: true }),
    place,
    createSectionWith: async (
      threadId: string,
      name: string,
    ): Promise<boolean> => {
      let section: Section;

      try {
        section = await api.createSection(name);
      } catch (error) {
        logFailed('section create', { threadId }, error);
        notify('sectionSaveFailed');
        return false;
      }

      logSaved('section create', { threadId, sectionId: section.id });

      store.setState((state) =>
        state.sections.some((existing) => existing.id === section.id)
          ? state
          : { sections: [...state.sections, { ...section, threadIds: [] }] },
      );

      // A refused move leaves the created section empty and the conversation where it was.
      return place(threadId, { place: 'section', sectionId: section.id });
    },
    renameSection: (sectionId: string, name: string): Promise<boolean> =>
      run('section rename', { sectionId }, 'sectionSaveFailed', async () => {
        const renamed = await api.renameSection(sectionId, name);

        store.setState((state) => ({
          sections: state.sections.map((section) =>
            section.id === sectionId
              ? { ...section, name: renamed.name }
              : section,
          ),
        }));
      }),
    moveSection: async (sectionId: string, to: number): Promise<boolean> => {
      const order = movedOrder(store.getState().sections, sectionId, to);
      if (order === null) return false;

      return run(
        'section order',
        { sectionId },
        'sectionSaveFailed',
        async () => {
          await api.orderSections(order);

          store.setState((state) => ({
            sections: [
              ...order.flatMap(
                (id) =>
                  state.sections.find((section) => section.id === id) ?? [],
              ),
              ...state.sections.filter(
                (section) => !order.includes(section.id),
              ),
            ],
          }));
        },
      );
    },
    deleteSection: (sectionId: string): Promise<boolean> =>
      run('section delete', { sectionId }, 'sectionDeleteFailed', async () => {
        await api.deleteSection(sectionId);

        store.setState((state) => ({
          sections: state.sections.filter(
            (section) => section.id !== sectionId,
          ),
        }));
      }),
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
        // 404: the thread is already gone — the user's intent is fulfilled.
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
          }
          if (!cleanup && !silent) notify('deleteFailed');

          throw error;
        }
      }

      forget(threadId);

      if (cleanup) {
        logger.info('[web-shell] empty thread cleanup done', {
          remoteId: threadId,
          outcome: 'deleted',
        });
      } else if (!silent) {
        notify('deleted');
      }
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
