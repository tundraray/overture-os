import { describe, expect, it } from 'vitest';
import { unseenEntries, type NewsEntry } from './whats-new-entries';

const entry = (id: string, date: string): NewsEntry => ({
  id,
  date,
  key: 'firstRunTour',
});

const ENTRIES = [
  entry('e3', '2026-12-05'),
  entry('e2', '2026-12-02'),
  entry('e1', '2026-11-20'),
];

/** 25 entries, newest first: `n25` on top, `n1` at the bottom, beyond the window's twenty. */
const MANY = Array.from({ length: 25 }, (_, index) =>
  entry(`n${25 - index}`, '2026-12-01'),
);

// AC-25.2, AC-25.5, KD-4, Invariant 5: red when an entry older than the employee's local creation day lights the dot, an
// entry at or below `newsSeenId` counts as unseen, or one beyond the last twenty does.
describe('unseenEntries — the rule of the "What\'s new" dot', () => {
  it.each<{
    name: string;
    createdAt: string;
    newsSeenId: string | null;
    entries: readonly NewsEntry[];
    expected: string[];
  }>([
    {
      name: 'never opened: every entry from the creation day on',
      createdAt: '2026-12-02T15:00:00.000Z',
      newsSeenId: null,
      entries: ENTRIES,
      expected: ['e3', 'e2'],
    },
    {
      // 23:30 UTC on 2 December is already 3 December in Berlin (vitest.config.ts TZ).
      name: 'created late in the evening UTC: the local day counts',
      createdAt: '2026-12-02T23:30:00.000Z',
      newsSeenId: null,
      entries: ENTRIES,
      expected: ['e3'],
    },
    {
      name: 'created after every entry: none',
      createdAt: '2026-12-06T08:00:00.000Z',
      newsSeenId: null,
      entries: ENTRIES,
      expected: [],
    },
    {
      name: 'seen up to the middle one: only those above it',
      createdAt: '2026-01-01T00:00:00.000Z',
      newsSeenId: 'e2',
      entries: ENTRIES,
      expected: ['e3'],
    },
    {
      name: 'seen the newest: none',
      createdAt: '2026-01-01T00:00:00.000Z',
      newsSeenId: 'e3',
      entries: ENTRIES,
      expected: [],
    },
    {
      name: 'the seen entry was removed: falls back to the creation day',
      createdAt: '2026-12-01T00:00:00.000Z',
      newsSeenId: 'gone',
      entries: ENTRIES,
      expected: ['e3', 'e2'],
    },
    {
      name: 'only the last twenty count',
      createdAt: '2026-01-01T00:00:00.000Z',
      newsSeenId: null,
      entries: MANY,
      expected: MANY.slice(0, 20).map((item) => item.id),
    },
  ])('$name', ({ createdAt, newsSeenId, entries, expected }) => {
    expect(
      unseenEntries(entries, { createdAt, newsSeenId }).map((item) => item.id),
    ).toEqual(expected);
  });
});
