import type {
  Comparison,
  TaskStatus,
  TestRunTest,
} from '@overture-os/contracts';

import { withStoppedPairsReset, withStoppedTestsReset } from './stopped-runs';

const PAST = '00000000-0000-4000-8000-000000000001';
const BASE = '00000000-0000-4000-8000-000000000002';
const PROPOSED = '00000000-0000-4000-8000-000000000003';
const RUN = '00000000-0000-4000-8000-000000000004';

function pair(verdict: Comparison['verdict']): Comparison {
  return {
    pastConversationId: PAST,
    baseReplayId: BASE,
    proposedReplayId: PROPOSED,
    verdict,
    reason: verdict === null ? null : 'reason',
    judgeRunId: null,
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

function test(
  ...rounds: (readonly [
    string | null,
    TestRunTest['rounds'][number]['verdict'],
  ])[]
): TestRunTest {
  return {
    task: 'task',
    expected: 'expected',
    rounds: rounds.map(([runId, verdict]) => ({
      runId,
      verdict,
      reason: verdict === null ? null : 'reason',
      judgeRunId: null,
    })),
  };
}

// KD-3, AC-02.3, Invariant 3.
// Catches: a judged test run again; a test cut off by the failure left without a new start; an earlier round's
//   slot touched.
describe('withStoppedTestsReset', () => {
  it.each([
    [
      'a test with a verdict -> unchanged',
      test([RUN, 'passed']),
      1,
      'stopped',
      test([RUN, 'passed']),
    ],
    [
      'no verdict, its run stopped -> reset',
      test([RUN, null]),
      1,
      'stopped',
      test(),
    ],
    [
      'no verdict, its run running -> unchanged',
      test([RUN, null]),
      1,
      'running',
      test([RUN, null]),
    ],
    [
      'no verdict, its run completed -> unchanged',
      test([RUN, null]),
      1,
      'completed',
      test([RUN, null]),
    ],
    [
      'round 2 stopped -> only round 2 reset',
      test([null, 'failed'], [RUN, null]),
      2,
      'stopped',
      test([null, 'failed']),
    ],
  ] as const)('%s', (_, given, round, status, expected) => {
    const statuses = new Map<string, TaskStatus>([[RUN, status]]);
    expect(withStoppedTestsReset([given], round, statuses)).toEqual([expected]);
  });
});

// judge-agent KD-4: a stopped judge is started again, its completed run is not.
// Catches: a test or a pair whose judge a stop cut off left without a verdict for good; its run replayed (paid twice).
describe('a stopped judge', () => {
  const JUDGE = '00000000-0000-4000-8000-000000000005';
  const judged = (status: TaskStatus) => new Map([[JUDGE, status]]);

  it('of a test loses only its judge', () => {
    const slot = { runId: RUN, verdict: null, reason: null, judgeRunId: JUDGE };
    const given: TestRunTest = { task: 't', expected: 'e', rounds: [slot] };
    expect(withStoppedTestsReset([given], 1, judged('stopped'))).toEqual([
      { ...given, rounds: [{ ...slot, judgeRunId: null }] },
    ]);
    expect(withStoppedTestsReset([given], 1, judged('running'))).toEqual([
      given,
    ]);
  });

  it('of a pair loses only its judge', () => {
    const given = { ...pair(null), judgeRunId: JUDGE };
    expect(withStoppedPairsReset([given], judged('stopped'))).toEqual([
      pair(null),
    ]);
  });
});
