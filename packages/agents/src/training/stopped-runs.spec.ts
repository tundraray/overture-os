import type {
  Assessment,
  AttemptPair,
  BaseReplay,
  TaskStatus,
  TestRunTest,
} from '@overture-os/contracts';

import {
  withStoppedBaseReset,
  withStoppedPairsReset,
  withStoppedTestsReset,
} from './stopped-runs';

const PAST = '00000000-0000-4000-8000-000000000001';
const REPLAY = '00000000-0000-4000-8000-000000000003';
const RUN = '00000000-0000-4000-8000-000000000004';
const JUDGE = '00000000-0000-4000-8000-000000000005';

const NO_RESULT: Assessment = { kind: 'no_result' };

const pair = (change: Partial<AttemptPair> = {}): AttemptPair => ({
  replayId: REPLAY,
  judgeRunId: null,
  base: null,
  attempt: null,
  ...change,
});

// trainer-continue design-server.md, KD-3; judge-agent KD-4.
// Catches: a decided pair or a base replay that ended started again (paid twice); a run cut off by the failure left
//   without a new start; a pair whose judge a stop cut off left undecided for good, or its replay run again.
describe('withStoppedPairsReset', () => {
  it.each([
    [
      'a decided pair -> unchanged',
      pair({ judgeRunId: JUDGE, base: NO_RESULT, attempt: NO_RESULT }),
      'stopped',
      pair({ judgeRunId: JUDGE, base: NO_RESULT, attempt: NO_RESULT }),
    ],
    [
      'its replay stopped -> reset',
      pair(),
      'stopped',
      pair({ replayId: null }),
    ],
    ['its replay running -> unchanged', pair(), 'running', pair()],
    ['its replay completed -> unchanged', pair(), 'completed', pair()],
    [
      'its judge stopped -> only the judge reset',
      pair({ judgeRunId: JUDGE, base: NO_RESULT }),
      'stopped',
      pair({ base: NO_RESULT }),
    ],
    [
      'its judge running -> unchanged',
      pair({ judgeRunId: JUDGE }),
      'running',
      pair({ judgeRunId: JUDGE }),
    ],
  ] as const)('%s', (_, given, status, expected) => {
    const statuses = new Map<string, TaskStatus>([
      [REPLAY, status],
      [JUDGE, status],
    ]);
    expect(withStoppedPairsReset([given], statuses)).toEqual([expected]);
  });
});

describe('withStoppedBaseReset', () => {
  const replay = (replayId: string | null): BaseReplay => ({
    pastConversationId: PAST,
    replayId,
    excluded: null,
  });

  it.each([
    ['stopped -> reset', 'stopped', replay(null)],
    ['failed -> unchanged', 'failed', replay(RUN)],
    ['running -> unchanged', 'running', replay(RUN)],
  ] as const)('a base replay %s', (_, status, expected) => {
    expect(
      withStoppedBaseReset([replay(RUN)], new Map([[RUN, status]])),
    ).toEqual([expected]);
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
      assessment: null,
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
// Catches: a test whose judge a stop cut off left without a verdict for good; its run replayed (paid twice).
describe('a stopped judge', () => {
  const judged = (status: TaskStatus) => new Map([[JUDGE, status]]);

  it('of a test loses only its judge', () => {
    const slot = {
      runId: RUN,
      verdict: null,
      reason: null,
      judgeRunId: JUDGE,
      assessment: null,
    };
    const given: TestRunTest = { task: 't', expected: 'e', rounds: [slot] };
    expect(withStoppedTestsReset([given], 1, judged('stopped'))).toEqual([
      { ...given, rounds: [{ ...slot, judgeRunId: null }] },
    ]);
    expect(withStoppedTestsReset([given], 1, judged('running'))).toEqual([
      given,
    ]);
  });
});
