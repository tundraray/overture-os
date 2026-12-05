import type {
  ConversationState,
  NotificationLevel,
} from '@overture-os/contracts';

export type DateGroupKey =
  'today' | 'yesterday' | 'previous7' | 'previous30' | 'older';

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
  /** The employee titled it by hand: no "Update title" (read-marks KD-5). */
  titleSetByHand: boolean;
  /** The conversation's own notification level; `null` — as the employee's default (live-feed KD-7). */
  notificationLevel: NotificationLevel | null;
};

/** A section of the employee's as the places store holds it: its conversations by server id. */
export type PlacedSection = {
  id: string;
  name: string;
  threadIds: readonly string[];
};

/** The list's order from page 1 (history-organisation KD-1): pinned ids in their order and the sections in theirs. */
export type ListPlaces = {
  pinned: readonly string[];
  sections: readonly PlacedSection[];
};

/** A group of the list: the pinned ones, a section of the employee's or a date group; the list titles each its way. */
export type ThreadGroup =
  | { kind: 'pinned'; entries: ThreadListEntry[] }
  | {
      kind: 'section';
      section: Pick<PlacedSection, 'id' | 'name'>;
      entries: ThreadListEntry[];
    }
  | { kind: 'date'; key: DateGroupKey; entries: ThreadListEntry[] };

const DATE_GROUP_ORDER: readonly DateGroupKey[] = [
  'today',
  'yesterday',
  'previous7',
  'previous30',
  'older',
];

const DAY_MS = 86_400_000;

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

function startOfDay(time: number): number {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dateKeyFor(days: number): DateGroupKey {
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days <= 7) return 'previous7';
  if (days <= 30) return 'previous30';
  return 'older';
}

// Array.prototype.sort is stable, so equal activity times keep their original order.
const byActivity = (entries: readonly ThreadListEntry[]): ThreadListEntry[] =>
  [...entries].sort((a, b) => b.activityAt - a.activityAt);

/** Calendar-day difference in the browser time zone; DST-safe via rounding (days of 23 or 25 hours). */
function dateGroups(
  entries: readonly ThreadListEntry[],
  now: Date,
): ThreadGroup[] {
  const today = startOfDay(now.getTime());
  const buckets = new Map<DateGroupKey, ThreadListEntry[]>();
  for (const entry of byActivity(entries)) {
    const key = dateKeyFor(
      Math.round((today - startOfDay(entry.activityAt)) / DAY_MS),
    );
    const bucket = buckets.get(key);
    if (bucket) bucket.push(entry);
    else buckets.set(key, [entry]);
  }
  return DATE_GROUP_ORDER.flatMap((key) => {
    const bucket = buckets.get(key);
    return bucket ? [{ kind: 'date' as const, key, entries: bucket }] : [];
  });
}

/**
 * The list's groups (history-organisation KD-1): the pinned ones in the store's order, the sections in the store's
 * order with their conversations by activity, then the date groups of the other rows. An id the store holds without a
 * row of the library (a deleted conversation) is skipped; a row stands in one group only.
 */
export function groupThreads(
  entries: readonly ThreadListEntry[],
  places: ListPlaces,
  now: Date,
): ThreadGroup[] {
  const byRemoteId = new Map<string, ThreadListEntry>();
  for (const entry of entries)
    if (entry.remoteId !== undefined) byRemoteId.set(entry.remoteId, entry);
  const placed = new Set<string>();
  const take = (ids: readonly string[]): ThreadListEntry[] =>
    ids.flatMap((id) => {
      const entry = byRemoteId.get(id);
      if (entry === undefined || placed.has(id)) return [];
      placed.add(id);
      return [entry];
    });

  const pinned = take(places.pinned);
  const sections = places.sections.map((section): ThreadGroup => ({
    kind: 'section',
    section: { id: section.id, name: section.name },
    entries: byActivity(take(section.threadIds)),
  }));
  const rest = entries.filter(
    (entry) => entry.remoteId === undefined || !placed.has(entry.remoteId),
  );
  return [
    ...(pinned.length > 0
      ? [{ kind: 'pinned' as const, entries: pinned }]
      : []),
    ...sections,
    ...dateGroups(rest, now),
  ];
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
