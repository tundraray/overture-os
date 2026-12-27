import type { HistoryGroup } from '@overture-os/client';
import type {
  ConversationState,
  NotificationLevel,
} from '@overture-os/contracts';

/** A conversation's history taken from another one: a fork, or an export file (history-organisation KD-7). */
export type ThreadOrigin = 'fork' | 'import';

export type ThreadListEntry = {
  id: string;
  remoteId: string | undefined;
  title: string | undefined;
  activityAt: number;
  /** The row's menu offers "Fork chat" (create-and-test FK-01). */
  forkable: boolean;
  /**
   * Where the history came from: a fork shows the branch icon (FK-02), a conversation imported from an export file the
   * import icon (history-organisation MC-17); `null` — its own history.
   */
  origin: ThreadOrigin | null;
  /** What the conversation is doing (improvements IM-09); `null` — read and idle, no mark. */
  state: ConversationState | null;
  /** The main agent has answered in it (read-marks KD-4). */
  answered: boolean;
  /** The user titled it by hand: no "Update title" (read-marks KD-5). */
  titleSetByHand: boolean;
  /** The conversation's own notification level; `null` — as the user's default (live-feed KD-7). */
  notificationLevel: NotificationLevel | null;
};

export type ThreadGroup = HistoryGroup<ThreadListEntry>;

export type ActivitySources = {
  /** Server activity time (`ThreadSummary.updatedAt`). */
  lastMessageAt: Date | undefined;
  /** Local lift written when a reply starts (D-11). */
  activityAt: number | undefined;
};

/** Effective activity time of a thread: the later of its two sources; a thread with neither counts as active now. */
export function entryActivityAt(
  { lastMessageAt, activityAt }: ActivitySources,
  now: Date,
): number {
  const times = [lastMessageAt?.getTime(), activityAt].filter(
    (time) => time !== undefined,
  );
  return times.length > 0 ? Math.max(...times) : now.getTime();
}

/** Where Alt+↑ / Alt+↓ lead from the conversation on screen (history-organisation AC-11.1). */
export type AdjacentThread =
  | { kind: 'open'; remoteId: string }
  /** The last loaded row and more pages exist: the next page is read and its first conversation opened. */
  | { kind: 'load-more' }
  | null;

/**
 * The neighbour of `currentRemoteId` in the list's order — the pinned ones, the sections, the date groups (KD-4). A
 * conversation the list does not hold (archived, or the new chat) has the first one after it and nothing before it;
 * a row without a server id cannot be opened by its address and is passed over.
 */
export function adjacentThread(
  groups: readonly ThreadGroup[],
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
  const target =
    direction === 'previous'
      ? index > 0
        ? ids[index - 1]
        : undefined
      : ids[index + 1];
  if (target !== undefined) return { kind: 'open', remoteId: target };
  return direction === 'next' && hasMore ? { kind: 'load-more' } : null;
}
