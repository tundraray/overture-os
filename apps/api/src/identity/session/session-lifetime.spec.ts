import { isSessionExpired } from './session-lifetime';

const NOW = new Date('2026-11-15T12:00:00.000Z');
const MINUTE_MS = 60_000;

/** The moment `minutes` (plus `extraMs`) before NOW. */
const ago = (minutes: number, extraMs = 0): Date =>
  new Date(NOW.getTime() - minutes * MINUTE_MS - extraMs);

// DC-2, AC-07.5: a session ends after the idle limit or the absolute limit, whichever comes first.
describe('a session expires by idle or absolute limit, whichever comes first', () => {
  it.each([
    // created (min ago, extra ms), last request (min ago, extra ms), expired
    { created: [600, 0], lastSeen: [480, 0], expired: false },
    { created: [600, 0], lastSeen: [480, 1], expired: true },
    { created: [1440, 0], lastSeen: [0, 0], expired: false },
    { created: [1440, 1], lastSeen: [0, 0], expired: true },
  ])(
    'created $created, last request $lastSeen -> expired $expired',
    ({ created, lastSeen, expired }) => {
      const times = {
        createdAt: ago(created[0]!, created[1]),
        lastSeenAt: ago(lastSeen[0]!, lastSeen[1]),
      };

      expect(
        isSessionExpired(
          times,
          { idleMinutes: 480, absoluteMinutes: 1440 },
          NOW,
        ),
      ).toBe(expired);
    },
  );
});
