import type { TestRunTest, TestVerdict } from '@overture-os/contracts';
import type { StepContext } from '@overture-os/runtime';

import type { Trainer } from '../trainer';

import { nextTestRunMove, type TestRunMove } from './test-run-step';

/** One test with a verdict per round; `null` — the round's run started, not judged yet. */
function test(...verdicts: (TestVerdict | null)[]): TestRunTest {
  return {
    task: 'task',
    expected: 'expected',
    rounds: verdicts.map((verdict) => ({
      runId: null,
      verdict,
      reason: null,
      judgeRunId: null,
      assessment: null,
    })),
  };
}

interface State {
  readonly takenAgentId: string | null;
  readonly agentId: string | null;
  readonly tests: readonly TestRunTest[];
  readonly versions: number;
  readonly fixClosed: boolean;
  readonly summaryClosed: boolean;
}

const state: State = {
  takenAgentId: null,
  agentId: 'agent',
  tests: [test('passed')],
  versions: 1,
  fixClosed: false,
  summaryClosed: false,
};

/** The move of a test run whose rows hold `state`; its fix task is number 3, its summary task number 4. */
async function moveOf({
  takenAgentId,
  agentId,
  tests,
  versions,
  fixClosed,
  summaryClosed,
}: State): Promise<TestRunMove> {
  const statusOf = (closed: boolean) => (closed ? 'completed' : 'in_progress');

  const trainer = {
    trainingRows: {
      find: async () => ({
        takenAgentId,
        agentId,
        tests,
        baseVersionId: 'version-1',
      }),
    },
    agentRows: {
      trainingVersions: async () => Array.from({ length: versions - 1 }),
    },
    sessionTaskRows: {
      list: async () => [
        { number: 3, status: statusOf(fixClosed) },
        { number: 4, status: statusOf(summaryClosed) },
      ],
    },
  } as unknown as Trainer;

  const { move } = await nextTestRunMove(trainer, {
    taskId: 'trainer',
  } as StepContext);

  return move;
}

describe('the next move of a test run', () => {
  it.each([
    ['taken -> the code ends', { takenAgentId: 'agent' }, { kind: 'taken' }],
    ['no agent -> the model', { agentId: null, tests: [] }, { kind: 'model' }],
    [
      'a test of round 1 unjudged -> round 1',
      { tests: [test('passed'), test(null)] },
      { kind: 'round', round: 1, requested: false },
    ],
    [
      'round 1 failed, no version, the fix open -> the model',
      { tests: [test('passed'), test('failed')] },
      { kind: 'model' },
    ],
    [
      'a version and a test of round 2 without its run -> round 2',
      { tests: [test('failed')], versions: 2 },
      { kind: 'round', round: 2, requested: false },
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
    [
      'a third version after the summary -> requested round 3',
      {
        tests: [test('failed', 'failed')],
        versions: 3,
        fixClosed: true,
        summaryClosed: true,
      },
      { kind: 'round', round: 3, requested: true },
    ],
  ] as const)('%s', async (_, change, move) => {
    expect(await moveOf({ ...state, ...change })).toEqual(move);
  });
});
