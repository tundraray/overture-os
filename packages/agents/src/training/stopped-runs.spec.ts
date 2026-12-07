import type { Comparison, TaskStatus } from '@overture-os/contracts';

import { withStoppedPairsReset } from './stopped-runs';

const PAST = '00000000-0000-4000-8000-000000000001';
const BASE = '00000000-0000-4000-8000-000000000002';
const PROPOSED = '00000000-0000-4000-8000-000000000003';

function pair(verdict: Comparison['verdict']): Comparison {
  return {
    pastConversationId: PAST,
    baseReplayId: BASE,
    proposedReplayId: PROPOSED,
    verdict,
    reason: verdict === null ? null : 'reason',
  };
}

const notStarted: Comparison = {
  ...pair(null),
  baseReplayId: null,
  proposedReplayId: null,
};

// trainer-continue design-server.md, KD-3, AC-02.2, Invariant 3.
// Catches: a decided pair replayed again (paid twice); a pair cut off by the failure left without a new start; a
//   pair whose replay still runs started a second time.
describe('withStoppedPairsReset', () => {
  it.each([
    [
      'a pair with a verdict -> unchanged',
      pair('equal'),
      'stopped',
      'stopped',
      pair('equal'),
    ],
    [
      'no verdict, one replay stopped, the other completed -> both reset',
      pair(null),
      'stopped',
      'completed',
      notStarted,
    ],
    [
      'no verdict, both replays stopped -> both reset',
      pair(null),
      'stopped',
      'stopped',
      notStarted,
    ],
    [
      'no verdict, a replay still running -> unchanged',
      pair(null),
      'stopped',
      'running',
      pair(null),
    ],
    [
      'no verdict, both replays finished, none stopped -> unchanged',
      pair(null),
      'completed',
      'failed',
      pair(null),
    ],
  ] as const)('%s', (_, comparison, base, proposed, expected) => {
    const statuses = new Map<string, TaskStatus>([
      [BASE, base],
      [PROPOSED, proposed],
    ]);
    expect(withStoppedPairsReset([comparison], statuses)).toEqual([expected]);
  });
});
