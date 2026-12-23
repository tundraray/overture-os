import { describe, expect, it } from 'vitest';

import { plannedWarning } from './connection-term';

const NOW = new Date('2026-06-01T12:00:00.000Z');

// Risk: a user is warned right after signing in, or about a connection that renews itself.
describe('plannedWarning', () => {
  it.each([
    {
      name: 'just over 24 hours to the end',
      refreshToken: null,
      expiresAt: new Date('2026-06-02T12:00:00.001Z'),
      expected: 'planned',
    },
    {
      name: 'exactly 24 hours to the end',
      refreshToken: null,
      expiresAt: new Date('2026-06-02T12:00:00.000Z'),
      expected: null,
    },
    {
      name: 'more than 24 hours, but the token is refreshed',
      refreshToken: 'refresh',
      expiresAt: new Date('2026-06-11T12:00:00.000Z'),
      expected: null,
    },
    {
      name: 'an unknown end',
      refreshToken: null,
      expiresAt: null,
      expected: null,
    },
  ])('$name: $expected', ({ refreshToken, expiresAt, expected }) => {
    expect(plannedWarning({ refreshToken, expiresAt }, NOW)).toBe(expected);
  });
});
