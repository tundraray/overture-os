import type { ThreadPlaceRequest } from '@overture-os/contracts';

import type { ListPlaces, PlacedSection } from './history-groups';

/** The failure notices of the conversation's place and the sections, one per action. */
export type PlaceFailure =
  | 'pinFailed'
  | 'unpinFailed'
  | 'moveFailed'
  | 'sectionSaveFailed'
  | 'sectionDeleteFailed';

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

/** Where the request puts the conversation: pinning puts it first. */
export function placed(
  state: ListPlaces,
  threadId: string,
  request: ThreadPlaceRequest,
): ListPlaces {
  const out = toDates(state, threadId);
  if (request.place === 'pinned') {
    return { ...out, pinned: [threadId, ...out.pinned] };
  }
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
export function placeFailure(
  state: ListPlaces,
  threadId: string,
  request: ThreadPlaceRequest,
): PlaceFailure {
  if (request.place === 'pinned') return 'pinFailed';
  if (request.place === 'dates' && state.pinned.includes(threadId)) {
    return 'unpinFailed';
  }

  return 'moveFailed';
}

/** The section order with one put at index `to`; `null` when it already stands there or `to` is outside the list. */
export function movedOrder(
  sections: readonly PlacedSection[],
  sectionId: string,
  to: number,
): string[] | null {
  const index = sections.findIndex((section) => section.id === sectionId);
  if (index === -1 || index === to || to < 0 || to >= sections.length) {
    return null;
  }

  const ids = sections
    .map((section) => section.id)
    .filter((id) => id !== sectionId);

  ids.splice(to, 0, sectionId);
  return ids;
}
