import type {
  Assessment,
  CheckTask,
  CriterionAnswer,
  RunNumbers,
} from '@overture-os/contracts';

import { compareVersions } from './comparison';

const NUMBERS: RunNumbers = {
  ending: 'completed',
  durationMs: 1000,
  steps: 2,
  modelCalls: 4,
  toolCalls: 3,
  toolResultChars: 100,
  subagents: 0,
  depth: 0,
  inputTokens: 500,
  outputTokens: 50,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0.5,
  errors: {
    invalidArguments: 0,
    refusals: 0,
    connection: 0,
    limits: 0,
    procedures: 0,
  },
  reAsks: 0,
};

const assessed = (
  answers: readonly CriterionAnswer[],
  rest: Partial<Extract<Assessment, { kind: 'assessed' }>> = {},
): Assessment => ({
  kind: 'assessed',
  criteria: answers.map((answer) => ({ answer, reason: 'So.' })),
  critical: [],
  scores: {},
  ...rest,
});

type Side = readonly [assessment: Assessment, numbers?: Partial<RunNumbers>];

/** A task of two criteria with the answers of its versions, the compared one last. */
const taskOf = (
  sides: readonly Side[],
  excluded: string | null = null,
): CheckTask => ({
  pastConversationId: null,
  text: 'Count the errors',
  criteria: ['It counts all errors', 'It names the service'],
  excluded,
  judgeRunId: null,
  answers: sides.map(([assessment, numbers]) => ({
    runId: null,
    numbers: { ...NUMBERS, ...numbers },
    assessment,
  })),
});

const BOTH_MET = assessed(['met', 'met']);
const NO_ANSWER: Assessment = { kind: 'no_answer', reason: 'It failed.' };
const NOT_JUDGED: Assessment = { kind: 'failed', reason: 'The judge failed.' };

/** Version 3 against version 2. */
function compared(tasks: readonly CheckTask[]) {
  const [comparison] = compareVersions({
    versions: [3],
    compareWith: 2,
    tasks,
  });

  return comparison!;
}

// Catches: a cheaper version shown as a loss or a worse one as a gain; a failed run or a silent judge counted as met; a
// score averaged over a task only one side has it on.
describe('a version against the one it is compared with', () => {
  it.each<[string, Side, Side, string, object | undefined]>([
    [
      'more criteria met is a gain',
      [BOTH_MET],
      [assessed(['met', 'not_met'])],
      'criteria',
      { version: 2, base: 1, difference: 1, change: 'gain' },
    ],
    [
      'a run without an answer meets nothing',
      [NO_ANSWER],
      [BOTH_MET],
      'criteria',
      { version: 0, base: 2, difference: -2, change: 'loss' },
    ],
    [
      'a criterion the judge could not verify is not met',
      [assessed(['met', 'unverifiable'])],
      [BOTH_MET],
      'criteria',
      { version: 1, base: 2, difference: -1, change: 'loss' },
    ],
    [
      'a critical error is a loss',
      [assessed(['met', 'met'], { critical: ['A wrong file.'] })],
      [BOTH_MET],
      'critical',
      { version: 1, base: 0, difference: 1, change: 'loss' },
    ],
    [
      'a lower cost is a gain',
      [BOTH_MET, { costUsd: 0.25 }],
      [BOTH_MET],
      'costUsd',
      { version: 0.25, base: 0.5, difference: -0.25, change: 'gain' },
    ],
    [
      'a longer run is a loss',
      [BOTH_MET, { durationMs: 1500 }],
      [BOTH_MET],
      'durationMs',
      { version: 1500, base: 1000, difference: 500, change: 'loss' },
    ],
    [
      'errors of every kind count together, and more of them is a loss',
      [
        BOTH_MET,
        { errors: { ...NUMBERS.errors, connection: 1, procedures: 2 } },
      ],
      [BOTH_MET],
      'errors',
      { version: 3, base: 0, difference: 3, change: 'loss' },
    ],
    [
      'equal numbers are no change',
      [BOTH_MET],
      [BOTH_MET],
      'toolCalls',
      { version: 3, base: 3, difference: 0, change: null },
    ],
    [
      'a higher score is a gain',
      [assessed(['met', 'met'], { scores: { grounding: 4 } })],
      [assessed(['met', 'met'], { scores: { grounding: 1 } })],
      'grounding',
      { version: 4, base: 1, difference: 3, change: 'gain' },
    ],
    [
      'a score only one side has makes no line',
      [assessed(['met', 'met'], { scores: { grounding: 4 } })],
      [NO_ANSWER],
      'grounding',
      undefined,
    ],
  ])('%s', (_, version, base, key, expected) => {
    const row = compared([taskOf([version, base])]).rows.find(
      (each) => each.key === key,
    );

    if (expected === undefined) expect(row).toBeUndefined();
    else expect(row).toEqual({ key, ...expected });
  });

  it('numbers are sums and scores are means over the tasks that were run', () => {
    const scored = (correctness: number) =>
      assessed(['met', 'unverifiable'], { scores: { correctness } });

    const result = compared([
      taskOf([[scored(4)], [scored(2)]]),
      taskOf([[scored(2)], [scored(3)]]),
      taskOf([[NOT_JUDGED], [BOTH_MET]]),
      taskOf(
        [
          [BOTH_MET, { costUsd: 9 }],
          [BOTH_MET, { costUsd: 9 }],
        ],
        'The past task is no longer available.',
      ),
    ]);

    expect(result).toMatchObject({
      version: 3,
      tasks: 3,
      criteriaTotal: 6,
      unverified: { version: 4, base: 2 },
    });

    const row = (key: string) => result.rows.find((each) => each.key === key);
    expect(row('criteria')).toMatchObject({ version: 2, base: 4 });
    expect(row('costUsd')).toMatchObject({ version: 1.5, base: 1.5 });

    expect(row('correctness')).toMatchObject({
      version: 3,
      base: 2.5,
      change: 'gain',
    });
  });

  it('a check with every task left out compares nothing', () => {
    expect(
      compareVersions({
        versions: [3],
        compareWith: 2,
        tasks: [taskOf([], 'Version 3 could not start: model_not_allowed.')],
      }),
    ).toEqual([]);
  });
});
