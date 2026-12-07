import type { TestRunTest, TestVerdict } from '@overture-os/contracts';

import { testRunMove } from './test-run-step';

/** One test with a verdict per round; `null` — the round's run started, not judged yet. */
function test(...verdicts: (TestVerdict | null)[]): TestRunTest {
  return {
    task: 'task',
    expected: 'expected',
    rounds: verdicts.map((verdict) => ({ runId: null, verdict, reason: null })),
  };
}

const state = {
  takenAgentId: null,
  agentId: 'agent',
  tests: [test('passed')],
  versions: 1,
  fixClosed: false,
  summaryClosed: false,
};

// design-trainer-dialog.md, hand-over rules 1–6 in their order.
// Catches: a model step after "take"; a round before the agent; a second round started while one is unjudged; the
//   automatic fix skipped or repeated.
describe('testRunMove', () => {
  it.each([
    ['taken -> the code ends', { takenAgentId: 'agent' }, { kind: 'taken' }],
    ['no agent -> the model', { agentId: null, tests: [] }, { kind: 'model' }],
    [
      'a test of round 1 unjudged -> round 1',
      { tests: [test('passed'), test(null)] },
      { kind: 'round', round: 1 },
    ],
    [
      'round 1 failed, no version, the fix open -> the model',
      { tests: [test('passed'), test('failed')] },
      { kind: 'model' },
    ],
    [
      'a version and a test of round 2 without its run -> round 2',
      { tests: [test('failed')], versions: 2 },
      { kind: 'round', round: 2 },
    ],
    [
      'the fix closed without a version -> nothing to fix',
      { tests: [test('failed')], fixClosed: true },
      { kind: 'nothing_to_fix' },
    ],
    [
      'both rounds judged -> the model',
      {
        tests: [test('failed', 'passed')],
        versions: 2,
        fixClosed: true,
        summaryClosed: true,
      },
      { kind: 'model' },
    ],
  ] as const)('%s', (_, change, move) => {
    expect(testRunMove({ ...state, ...change })).toEqual(move);
  });
});
