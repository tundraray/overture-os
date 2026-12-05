import { describe, expect, it } from 'vitest';
import {
  adjacentThread,
  entryActivityAt,
  groupThreads,
  type DateGroupKey,
  type ListPlaces,
  type ThreadGroup,
  type ThreadListEntry,
} from './group-threads';

/** Local wall-clock time in the test zone (Europe/Berlin, set in vitest.config.ts). */
function local(
  year: number,
  month: number,
  day: number,
  hours = 12,
  minutes = 0,
): Date {
  return new Date(year, month - 1, day, hours, minutes);
}

function entry(id: string, activityAt: Date | number): ThreadListEntry {
  return {
    id,
    remoteId: id,
    title: `Conversation ${id}`,
    activityAt:
      typeof activityAt === 'number' ? activityAt : activityAt.getTime(),
    forkable: true,
    origin: null,
    state: null,
    answered: false,
    titleSetByHand: false,
    notificationLevel: null,
  };
}

const NO_PLACES: ListPlaces = { pinned: [], sections: [] };

const titleOf = (group: ThreadGroup): string =>
  group.kind === 'date'
    ? group.key
    : group.kind === 'section'
      ? `section ${group.section.name}`
      : 'pinned';

function keyOf(activityAt: Date, now: Date): DateGroupKey | undefined {
  const group = groupThreads([entry('x', activityAt)], NO_PLACES, now)[0];
  return group?.kind === 'date' ? group.key : undefined;
}

function shape(
  entries: readonly ThreadListEntry[],
  now: Date,
  places: ListPlaces = NO_PLACES,
): Array<[string, string[]]> {
  return groupThreads(entries, places, now).map((group) => [
    titleOf(group),
    group.entries.map((e) => e.id),
  ]);
}

describe('groupThreads', () => {
  it('runs in Europe/Berlin, whose clocks change on 2026-03-29', () => {
    expect(new Date(2026, 2, 28).getTimezoneOffset()).not.toBe(
      new Date(2026, 2, 30).getTimezoneOffset(),
    );
  });

  it('AC-01.1: today, yesterday, 5 and 40 days ago form exactly four groups in order, no empty ones', () => {
    const now = local(2026, 10, 30, 15);
    const entries = [
      entry('d40', local(2026, 9, 20, 9)),
      entry('d0', local(2026, 10, 30, 8)),
      entry('d5', local(2026, 10, 25, 18)),
      entry('d1', local(2026, 10, 29, 23)),
    ];

    expect(shape(entries, now)).toEqual([
      ['today', ['d0']],
      ['yesterday', ['d1']],
      ['previous7', ['d5']],
      ['older', ['d40']],
    ]);
  });

  it.each([
    { days: -1, expected: 'today' },
    { days: 0, expected: 'today' },
    { days: 1, expected: 'yesterday' },
    { days: 2, expected: 'previous7' },
    { days: 7, expected: 'previous7' },
    { days: 8, expected: 'previous30' },
    { days: 30, expected: 'previous30' },
    { days: 31, expected: 'older' },
  ] as const)(
    'a thread $days calendar day(s) old falls into $expected',
    ({ days, expected }) => {
      const now = local(2026, 6, 15, 10);
      expect(keyOf(local(2026, 6, 15 - days, 22), now)).toBe(expected);
    },
  );

  it.each([
    {
      name: '23-hour day: 2026-03-28 23:30 seen at 2026-03-29 12:00',
      activity: local(2026, 3, 28, 23, 30),
      now: local(2026, 3, 29, 12),
      expected: 'yesterday',
    },
    {
      name: '23-hour day: 2026-03-29 00:30 seen at 2026-03-29 12:00',
      activity: local(2026, 3, 29, 0, 30),
      now: local(2026, 3, 29, 12),
      expected: 'today',
    },
    {
      name: '23-hour day: 2026-03-29 12:00 seen at 2026-03-30 12:00',
      activity: local(2026, 3, 29, 12),
      now: local(2026, 3, 30, 12),
      expected: 'yesterday',
    },
    {
      name: 'spring gap inside 8 days: 2026-03-24 seen at 2026-04-01',
      activity: local(2026, 3, 24, 12),
      now: local(2026, 4, 1, 12),
      expected: 'previous30',
    },
    {
      name: '25-hour day: 2026-10-24 23:30 seen at 2026-10-25 23:30',
      activity: local(2026, 10, 24, 23, 30),
      now: local(2026, 10, 25, 23, 30),
      expected: 'yesterday',
    },
    {
      name: '25-hour day: 2026-10-18 12:00 seen at 2026-10-25 23:30 (boundary 7)',
      activity: local(2026, 10, 18, 12),
      now: local(2026, 10, 25, 23, 30),
      expected: 'previous7',
    },
    {
      name: '25-hour day: 2026-10-25 23:30 seen at 2026-10-26 00:10',
      activity: local(2026, 10, 25, 23, 30),
      now: local(2026, 10, 26, 0, 10),
      expected: 'yesterday',
    },
  ] as const)(
    'DST in Europe/Berlin — $name → $expected',
    ({ activity, now, expected }) => {
      expect(keyOf(activity, now)).toBe(expected);
    },
  );

  it('keeps the original order of threads with equal activity time', () => {
    const now = local(2026, 10, 30, 15);
    const same = local(2026, 10, 30, 10);
    const entries = [
      entry('first', same),
      entry('second', same),
      entry('third', same),
      entry('newer', local(2026, 10, 30, 11)),
    ];

    expect(shape(entries, now)).toEqual([
      ['today', ['newer', 'first', 'second', 'third']],
    ]);
  });

  it('AC-19.1: concatenating a second page keeps group order monotonic — no today after yesterday', () => {
    const now = local(2026, 10, 30, 15);
    const pageOne = [
      entry('p1-today', local(2026, 10, 30, 9)),
      entry('p1-yesterday', local(2026, 10, 29, 9)),
    ];
    const pageTwo = [
      entry('p2-today', local(2026, 10, 30, 8)),
      entry('p2-old', local(2026, 8, 1, 9)),
    ];

    expect(shape([...pageOne, ...pageTwo], now)).toEqual([
      ['today', ['p1-today', 'p2-today']],
      ['yesterday', ['p1-yesterday']],
      ['older', ['p2-old']],
    ]);
  });

  describe('ordering', () => {
    const now = local(2026, 10, 30, 15);
    const lastMessageAt = {
      a: local(2026, 10, 30, 9),
      b: local(2026, 10, 30, 11),
      c: local(2026, 10, 27, 10),
    };
    const lifted: Partial<Record<keyof typeof lastMessageAt, number>> = {
      c: now.getTime() - 60_000,
    };

    it.each<{
      readonly name: string;
      readonly entries: readonly ThreadListEntry[];
      readonly expected: Array<[string, string[]]>;
    }>([
      {
        name: 'an empty list yields no groups',
        entries: [],
        expected: [],
      },
      {
        name: 'sorts by activity time descending inside and across groups; a locally lifted thread moves to the top',
        entries: (['a', 'b', 'c'] as const).map((id) =>
          entry(
            id,
            entryActivityAt(
              { lastMessageAt: lastMessageAt[id], activityAt: lifted[id] },
              now,
            ),
          ),
        ),
        expected: [['today', ['c', 'b', 'a']]],
      },
      {
        name: 'a thread without sort keys lands at the top of today instead of disappearing',
        entries: [
          entry('known', local(2026, 10, 30, 9)),
          entry(
            'fresh',
            entryActivityAt(
              { lastMessageAt: undefined, activityAt: undefined },
              now,
            ),
          ),
        ],
        expected: [['today', ['fresh', 'known']]],
      },
    ])('$name', ({ entries, expected }) => {
      expect(shape(entries, now)).toEqual(expected);
    });
  });
});

// KD-1, AC-05.1–AC-05.4: the order of the pinned ones and the sections comes from the places store, not activity.
describe('groupThreads — pinned and sections', () => {
  const now = local(2026, 10, 30, 15);
  const at = (hours: number) => local(2026, 10, 30, hours);

  it.each<{
    readonly name: string;
    readonly entries: readonly ThreadListEntry[];
    readonly places: ListPlaces;
    readonly expected: Array<[string, string[]]>;
  }>([
    {
      name: 'two pinned follow the store order, not activity, and leave the date groups',
      entries: [entry('a', at(9)), entry('b', at(8)), entry('c', at(10))],
      places: { pinned: ['b', 'a'], sections: [] },
      expected: [
        ['pinned', ['b', 'a']],
        ['today', ['c']],
      ],
    },
    {
      name: 'a new answer in a pinned one keeps the pinned order',
      entries: [entry('a', at(14)), entry('b', at(8))],
      places: { pinned: ['b', 'a'], sections: [] },
      expected: [['pinned', ['b', 'a']]],
    },
    {
      name: 'an unpinned one goes back to its date group',
      entries: [entry('a', at(9)), entry('b', local(2026, 10, 29, 9))],
      places: { pinned: ['a'], sections: [] },
      expected: [
        ['pinned', ['a']],
        ['yesterday', ['b']],
      ],
    },
    {
      name: 'sections follow the store order, conversations inside by activity; an empty one is a group without rows',
      entries: [
        entry('s1', at(8)),
        entry('s2', at(11)),
        entry('r1', at(9)),
        entry('d', at(7)),
      ],
      places: {
        pinned: [],
        sections: [
          { id: 'x', name: 'Reports', threadIds: ['r1'] },
          { id: 'y', name: 'Empty', threadIds: [] },
          { id: 'z', name: 'Client', threadIds: ['s1', 's2'] },
        ],
      },
      expected: [
        ['section Reports', ['r1']],
        ['section Empty', []],
        ['section Client', ['s2', 's1']],
        ['today', ['d']],
      ],
    },
    {
      name: 'an id of the store without a library row is skipped; a row stands in one group only',
      entries: [entry('a', at(9)), entry('b', at(8))],
      places: {
        pinned: ['gone', 'a'],
        sections: [{ id: 'x', name: 'Client', threadIds: ['a', 'b', 'gone'] }],
      },
      expected: [
        ['pinned', ['a']],
        ['section Client', ['b']],
      ],
    },
    {
      name: 'a row without a server id stays in the date groups',
      entries: [{ ...entry('new', at(12)), remoteId: undefined }],
      places: { pinned: ['new'], sections: [] },
      expected: [['today', ['new']]],
    },
  ])('$name', ({ entries, places, expected }) => {
    expect(shape(entries, now, places)).toEqual(expected);
  });
});

// AC-11.1: Alt+↑ / Alt+↓ walk the list in the order it is drawn. Red when the walk leaves the group order, skips a
// group boundary or loses the "read the next page" signal at the last loaded row.
describe('adjacentThread — the order Alt+↑ / Alt+↓ walk', () => {
  const now = local(2026, 10, 30, 15);
  const at = (hours: number) => local(2026, 10, 30, hours);
  // Drawn order: p (pinned), s (section), d1, d2 (today, by activity).
  const groups = groupThreads(
    [
      entry('d2', at(9)),
      entry('s', at(14)),
      entry('p', at(8)),
      entry('d1', at(10)),
    ],
    { pinned: ['p'], sections: [{ id: 'x', name: 'X', threadIds: ['s'] }] },
    now,
  );

  it.each<{
    readonly name: string;
    readonly current: string | undefined;
    readonly direction: 'previous' | 'next';
    readonly hasMore: boolean;
    readonly expected: ReturnType<typeof adjacentThread>;
  }>([
    {
      name: 'the middle of a date group, down',
      current: 'd1',
      direction: 'next',
      hasMore: false,
      expected: { kind: 'open', remoteId: 'd2' },
    },
    {
      name: 'the middle of a date group, up',
      current: 'd2',
      direction: 'previous',
      hasMore: false,
      expected: { kind: 'open', remoteId: 'd1' },
    },
    {
      name: 'from the pinned one into the section',
      current: 'p',
      direction: 'next',
      hasMore: false,
      expected: { kind: 'open', remoteId: 's' },
    },
    {
      name: 'from the section into the date groups',
      current: 's',
      direction: 'next',
      hasMore: false,
      expected: { kind: 'open', remoteId: 'd1' },
    },
    {
      name: 'the first one, up: nothing',
      current: 'p',
      direction: 'previous',
      hasMore: false,
      expected: null,
    },
    {
      name: 'the last loaded row with more pages, down: read the next page',
      current: 'd2',
      direction: 'next',
      hasMore: true,
      expected: { kind: 'load-more' },
    },
    {
      name: 'the last conversation of the list, down: nothing',
      current: 'd2',
      direction: 'next',
      hasMore: false,
      expected: null,
    },
    {
      name: 'a conversation outside the list, down: the first one',
      current: 'archived',
      direction: 'next',
      hasMore: false,
      expected: { kind: 'open', remoteId: 'p' },
    },
    {
      name: 'the new chat, down: the first one',
      current: undefined,
      direction: 'next',
      hasMore: true,
      expected: { kind: 'open', remoteId: 'p' },
    },
    {
      name: 'a conversation outside the list, up: nothing',
      current: 'archived',
      direction: 'previous',
      hasMore: false,
      expected: null,
    },
  ])('$name', ({ current, direction, hasMore, expected }) => {
    expect(adjacentThread(groups, current, direction, hasMore)).toEqual(
      expected,
    );
  });
});

describe('entryActivityAt', () => {
  const now = local(2026, 10, 30, 15);

  it.each([
    {
      name: 'server time only',
      input: { lastMessageAt: local(2026, 10, 29, 9), activityAt: undefined },
      expected: local(2026, 10, 29, 9).getTime(),
    },
    {
      name: 'local lift later than server time',
      input: {
        lastMessageAt: local(2026, 10, 29, 9),
        activityAt: local(2026, 10, 30, 14).getTime(),
      },
      expected: local(2026, 10, 30, 14).getTime(),
    },
    {
      name: 'server time later than local lift',
      input: {
        lastMessageAt: local(2026, 10, 30, 14),
        activityAt: local(2026, 10, 29, 9).getTime(),
      },
      expected: local(2026, 10, 30, 14).getTime(),
    },
    {
      name: 'local lift only',
      input: {
        lastMessageAt: undefined,
        activityAt: local(2026, 10, 30, 14).getTime(),
      },
      expected: local(2026, 10, 30, 14).getTime(),
    },
    {
      name: 'neither key → now',
      input: { lastMessageAt: undefined, activityAt: undefined },
      expected: now.getTime(),
    },
  ])('$name', ({ input, expected }) => {
    expect(entryActivityAt(input, now)).toBe(expected);
  });
});
