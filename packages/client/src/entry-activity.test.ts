import { describe, expect, it } from 'vitest';

import { entryActivityAt } from './entry-activity';
import { localDate } from './testing';

describe('entryActivityAt', () => {
  const now = localDate(2026, 10, 30, 15);

  it.each([
    {
      name: 'server time later than local lift',
      input: {
        lastMessageAt: localDate(2026, 10, 30, 14),
        activityAt: localDate(2026, 10, 29, 9).getTime(),
      },
      expected: localDate(2026, 10, 30, 14).getTime(),
    },
    {
      name: 'a local lift later than the server time',
      input: {
        lastMessageAt: localDate(2026, 10, 27, 10),
        activityAt: localDate(2026, 10, 30, 14).getTime(),
      },
      expected: localDate(2026, 10, 30, 14).getTime(),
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
