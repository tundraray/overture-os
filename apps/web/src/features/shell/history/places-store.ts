import type {
  Section,
  ThreadListItem,
  ThreadListSection,
  ThreadPlaceRequest,
} from '@overture-os/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import type { ShellStatusStore } from '@/lib/shell/shell-status-store';
import type { logger as appLogger } from '@/lib/logger';
import type { ListPlaces, PlacedSection } from './group-threads';

/** MC-6: the failure notices of the conversation's place and the sections, one per action. */
export type PlaceFailure =
  | 'pinFailed'
  | 'unpinFailed'
  | 'moveFailed'
  | 'sectionSaveFailed'
  | 'sectionDeleteFailed';

/** The list operations' notices: a renamed, deleted or archived conversation's, and the MC-6 failures above. */
type PlaceNotice =
  PlaceFailure | 'renameFailed' | 'deleted' | 'deleteFailed' | 'archiveFailed';

export type OperationNotifier = Record<PlaceNotice, () => void>;

export type PlacesState = ListPlaces & {
  /**
   * A page after the first was loaded since page 1 was last read: a re-read of page 1 would drop it, so the list
   * re-reads only while this is false (history-organisation KD-1).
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
   * was and the MC-6 notice names the action; each resolves with whether it was saved and never rejects.
   */
  place: (threadId: string, request: ThreadPlaceRequest) => Promise<boolean>;
  /** Flow 1: creates the section, then puts the conversation in it; resolves with whether the conversation is in it. */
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

const without = (ids: readonly string[], id: string): string[] =>
  ids.filter((other) => other !== id);

/** The conversation out of every group the store holds: it stands in the date groups. */
function toDates(state: ListPlaces, threadId: string): ListPlaces {
  return {
    pinned: without(state.pinned, threadId),
    sections: state.sections.map((section) => ({
      ...section,
      threadIds: without(section.threadIds, threadId),
    })),
  };
}

/** Where the request puts the conversation (design-server «Список и место беседы»): pinning puts it first. */
function placed(
  state: ListPlaces,
  threadId: string,
  request: ThreadPlaceRequest,
): ListPlaces {
  const out = toDates(state, threadId);
  if (request.place === 'pinned')
    return { ...out, pinned: [threadId, ...out.pinned] };
  if (request.place === 'dates') return out;
  return {
    ...out,
    sections: out.sections.map((section) =>
      section.id === request.sectionId
        ? { ...section, threadIds: [...section.threadIds, threadId] }
        : section,
    ),
  };
}

/** The failure a place change is named by: taking a pinned one to the dates is unpinning it. */
function placeFailure(
  state: ListPlaces,
  threadId: string,
  request: ThreadPlaceRequest,
): PlaceFailure {
  if (request.place === 'pinned') return 'pinFailed';
  if (request.place === 'dates' && state.pinned.includes(threadId))
    return 'unpinFailed';
  return 'moveFailed';
}

/** The section order with one put at index `to`; `null` when it already stands there or `to` is outside the list. */
function movedOrder(
  sections: readonly PlacedSection[],
  sectionId: string,
  to: number,
): string[] | null {
  const index = sections.findIndex((section) => section.id === sectionId);
  if (index === -1 || index === to || to < 0 || to >= sections.length)
    return null;
  const ids = sections
    .map((section) => section.id)
    .filter((id) => id !== sectionId);
  ids.splice(to, 0, sectionId);
  return ids;
}

/**
 * The places of the conversation list (history-organisation KD-1): the pinned ids and the sections of page 1, filled
 * by the list adapter, and the actions the menus, the drag and the palette call.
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

  /** Runs one request; on failure logs it, notifies and resolves `false`. */
  const run = async (
    event: string,
    ids: Record<string, string>,
    failure: PlaceFailure,
    request: () => Promise<void>,
  ): Promise<boolean> => {
    try {
      await request();
      logger.info(`[web-shell] ${event} saved`, ids);
      return true;
    } catch (error) {
      logger.error(`[web-shell] ${event} failed`, {
        ...ids,
        ...describeApiError(error),
      });
      notify(failure);
      return false;
    }
  };

  const forget = (threadId: string): void => {
    feeds.forget(threadId);
    status.getState().forgetThread(threadId);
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

  return Object.assign(store, {
    readFirstPage: ({
      pinned,
      sections,
    }: {
      pinned: readonly ThreadListItem[];
      sections: readonly ThreadListSection[];
    }): void =>
      store.setState({
        pinned: pinned.map((thread) => thread.id),
        sections: sections.map((section) => ({
          id: section.id,
          name: section.name,
          threadIds: section.threads.map((thread) => thread.id),
        })),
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
        logger.error('[web-shell] section create failed', {
          threadId,
          ...describeApiError(error),
        });
        notify('sectionSaveFailed');
        return false;
      }
      logger.info('[web-shell] section create saved', {
        threadId,
        sectionId: section.id,
      });
      store.setState((state) => ({
        sections: [
          ...state.sections,
          { id: section.id, name: section.name, threadIds: [] },
        ],
      }));
      // A refused move leaves the created section empty and the conversation where it was (Flow 1).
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
            sections: order.flatMap(
              (id) => state.sections.find((section) => section.id === id) ?? [],
            ),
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
