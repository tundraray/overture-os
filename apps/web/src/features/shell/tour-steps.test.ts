import { describe, expect, it } from 'vitest';
import { tourOpensItself } from './tour-steps';

// AC-26.1, AC-26.4, KD-2: red when the tour opens for an employee created before its release or after the tour mark.
describe('tourOpensItself — the rule of the first-run tour', () => {
  it.each([
    {
      name: 'a new employee without the mark',
      createdAt: '2026-12-08T09:30:00.000Z',
      tourDone: false,
      expected: true,
    },
    {
      name: 'created at the release itself',
      createdAt: '2026-12-06T00:00:00.000Z',
      tourDone: false,
      expected: true,
    },
    {
      name: 'a new employee who finished or skipped it',
      createdAt: '2026-12-08T09:30:00.000Z',
      tourDone: true,
      expected: false,
    },
    {
      name: 'an employee created before the release',
      createdAt: '2026-12-05T23:59:59.000Z',
      tourDone: false,
      expected: false,
    },
  ])('$name: $expected', ({ createdAt, tourDone, expected }) => {
    expect(tourOpensItself({ createdAt, tourDone })).toBe(expected);
  });
});
