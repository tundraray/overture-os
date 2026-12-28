import type {
  Section,
  ThreadListItem,
  ThreadListSection,
  ThreadPlaceRequest,
} from '@overture-os/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ChatApi } from './chat-api';
import {
  listPlaces,
  type ListPlaces,
  type PlacedSection,
} from './history-groups';

/** MC-6: the failure notices of the conversation's place and the sections, one per action. */
export type PlaceFailure =
  | 'pinFailed'
  | 'unpinFailed'
  | 'moveFailed'
  | 'sectionSaveFailed'
  | 'sectionDeleteFailed';

export type PlacesState = ListPlaces & {
  /**
   * A page after the first was loaded since page 1 was last read: a re-read of page 1 would drop it, so the list
   * re-reads only while this is false (history-organisation KD-1).
   */
  nextPageLoaded: boolean;
};

export type HistoryPlacesStore = StoreApi<PlacesState> & {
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
};

export type ListPlaceActions = Pick<
  HistoryPlacesStore,
  'place' | 'createSectionWith' | 'renameSection' | 'deleteSection'
> & {
  moveSection: (section: Section, to: number) => Promise<boolean>;
};

type HistoryPlacesInput = {
  api: Pick<
    ChatApi,
    | 'placeThread'
    | 'createSection'
    | 'renameSection'
    | 'deleteSection'
    | 'orderSections'
  >;
  notify: (notice: PlaceFailure) => void;
  onSaved?: (event: string, ids: Record<string, string>) => void;
  onError?: (
    event: string,
    ids: Record<string, string>,
    error: unknown,
  ) => void;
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
export function createHistoryPlacesStore({
  api,
  notify,
  onSaved,
  onError,
}: HistoryPlacesInput): HistoryPlacesStore {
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
      onSaved?.(event, ids);
      return true;
    } catch (error) {
      onError?.(event, ids, error);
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
        onError?.('section create', { threadId }, error);
        notify('sectionSaveFailed');
        return false;
      }
      onSaved?.('section create', {
        threadId,
        sectionId: section.id,
      });
      store.setState((state) =>
        state.sections.some((existing) => existing.id === section.id)
          ? state
          : { sections: [...state.sections, { ...section, threadIds: [] }] },
      );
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
  });
}
