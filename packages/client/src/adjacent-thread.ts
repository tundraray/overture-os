import type { HistoryGroup } from './history-groups';

/** Where Alt+↑ / Alt+↓ lead from the conversation on screen. */
type AdjacentThread =
  | { kind: 'open'; remoteId: string }
  /** The last loaded row and more pages exist: the next page is read and its first conversation opened. */
  | { kind: 'load-more' }
  | null;

function neighbourOf(
  ids: readonly string[],
  index: number,
  direction: 'previous' | 'next',
): string | undefined {
  if (direction === 'next') return ids[index + 1];

  return index > 0 ? ids[index - 1] : undefined;
}

/**
 * The neighbour of `currentRemoteId` in the list's order — the pinned ones, the sections, the date groups. A
 * conversation the list does not hold (archived, or the new chat) has the first one after it and nothing before it;
 * a row without a server id cannot be opened by its address and is passed over.
 */
export function adjacentThread(
  groups: readonly HistoryGroup<{ remoteId: string | undefined }>[],
  currentRemoteId: string | undefined,
  direction: 'previous' | 'next',
  hasMore: boolean,
): AdjacentThread {
  const ids = groups.flatMap((group) =>
    group.entries.flatMap((entry) =>
      entry.remoteId === undefined ? [] : [entry.remoteId],
    ),
  );

  const index =
    currentRemoteId === undefined ? -1 : ids.indexOf(currentRemoteId);

  const target = neighbourOf(ids, index, direction);

  if (target !== undefined) return { kind: 'open', remoteId: target };

  return direction === 'next' && hasMore ? { kind: 'load-more' } : null;
}
