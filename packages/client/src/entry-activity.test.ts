import { describe, expect, it } from 'vitest';

import { entryActivityAt } from './entry-activity';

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

describe('entryActivityAt', () => {
  const now = local(2026, 10, 30, 15);

  it.each([
    {
      name: 'server time later than local lift',
      input: {
        lastMessageAt: local(2026, 10, 30, 14),
        activityAt: local(2026, 10, 29, 9).getTime(),
      },
      expected: local(2026, 10, 30, 14).getTime(),
    },
    {
      name: 'a local lift later than the server time',
      input: {
        lastMessageAt: local(2026, 10, 27, 10),
        activityAt: local(2026, 10, 30, 14).getTime(),
      },
      expected: local(2026, 10, 30, 14).getTime(),
    },
    {
      name: 'neither: active now, so the thread does not disappear from the top',
      input: { lastMessageAt: undefined, activityAt: undefined },
      expected: now.getTime(),
    },
  ])('$name', ({ input, expected }) => {
    expect(entryActivityAt(input, now)).toBe(expected);
  });
});
