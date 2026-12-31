import type {
  ThreadListItem,
  ThreadListSection,
  ThreadSummary,
} from '@overture-os/contracts';

export function threadOrigin(forkedFrom: ThreadSummary['forkedFrom']) {
  if (forkedFrom === null) return null;

  return forkedFrom.threadId === null ? 'import' : 'fork';
}

export type DateGroupKey =
  'today' | 'yesterday' | 'previous7' | 'previous30' | 'older';

/** A section of the user's as the places store holds it: its conversations by server id. */
export type PlacedSection = {
  id: string;
  name: string;
  threadIds: readonly string[];
};

/** The list's order from page 1: pinned ids in their order and the sections in theirs. */
export type ListPlaces = {
  pinned: readonly string[];
  sections: readonly PlacedSection[];
};

/** The rows of one date group. */
export type DateGroup<Entry> = {
  kind: 'date';
  key: DateGroupKey;
  entries: Entry[];
};

/** A group of the list: the pinned ones, a section of the user's or a date group; the list titles each its way. */
export type HistoryGroup<Entry> =
  | { kind: 'pinned'; entries: Entry[] }
  | {
      kind: 'section';
      section: Pick<PlacedSection, 'id' | 'name'>;
      entries: Entry[];
    }
  | DateGroup<Entry>;

const DATE_GROUP_ORDER: readonly DateGroupKey[] = [
  'today',
  'yesterday',
  'previous7',
  'previous30',
  'older',
];

const DAY_MS = 86_400_000;

export function listPlaces(
  pinned: readonly ThreadListItem[],
  sections: readonly ThreadListSection[],
): ListPlaces {
  return {
    pinned: pinned.map((thread) => thread.id),
    sections: sections.map((section) => ({
      id: section.id,
      name: section.name,
      threadIds: section.threads.map((thread) => thread.id),
    })),
  };
}

type DatedRow = { activityAt: number };

type HistoryRow = DatedRow & { remoteId: string | undefined };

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
const byActivity = <Entry extends DatedRow>(
  entries: readonly Entry[],
): Entry[] => [...entries].sort((a, b) => b.activityAt - a.activityAt);

/**
 * Rows by the day of their last change, the latest first. Calendar-day difference in the browser time zone; DST-safe
 * via rounding (days of 23 or 25 hours).
 */
export function dateGroups<Entry extends DatedRow>(
  entries: readonly Entry[],
  now: Date,
): DateGroup<Entry>[] {
  const today = startOfDay(now.getTime());
  const buckets = new Map<DateGroupKey, Entry[]>();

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
 * The list's groups: the pinned ones in the store's order, the sections in the store's
 * order with their conversations by activity, then the date groups of the other rows. An id the store holds without a
 * row of the library (a deleted conversation) is skipped; a row stands in one group only.
 */
export function groupThreads<Entry extends HistoryRow>(
  entries: readonly Entry[],
  places: ListPlaces,
  now: Date,
): HistoryGroup<Entry>[] {
  const byRemoteId = new Map<string, Entry>();

  for (const entry of entries) {
    if (entry.remoteId !== undefined) byRemoteId.set(entry.remoteId, entry);
  }

  const placed = new Set<string>();

  const take = (ids: readonly string[]): Entry[] =>
    ids.flatMap((id) => {
      const entry = byRemoteId.get(id);
      if (entry === undefined || placed.has(id)) return [];

      placed.add(id);
      return [entry];
    });

  const pinned = take(places.pinned);

  const sections = places.sections.map((section): HistoryGroup<Entry> => ({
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

export function historyGroupKey(group: HistoryGroup<unknown>): string {
  return group.kind === 'section'
    ? `section:${group.section.id}`
    : group.kind === 'date'
      ? `date:${group.key}`
      : 'pinned';
}
