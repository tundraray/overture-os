import type { Assessment, RunNumbers } from '@overture-os/contracts';

import { attemptOutcome, type AttemptPair } from './attempt-outcome';

const numbers = (costUsd: number, durationMs = 1000): RunNumbers => ({
  ending: 'completed',
  durationMs,
  steps: 2,
  modelCalls: 2,
  toolCalls: 1,
  subagents: 0,
  depth: 0,
  inputTokens: 100,
  outputTokens: 10,
  cacheReadTokens: 50,
  cacheWriteTokens: 0,
  costUsd,
  errors: {
    invalidArguments: 0,
    refusals: 0,
    connection: 0,
    limits: 0,
    procedures: 0,
  },
  reAsks: 0,
});

const scored = (quality: number, critical: string[] = []): Assessment => ({
  kind: 'assessed',
  scores: {},
  critical,
  quality,
  reason: 'r',
});

const NOT_ASSESSED: Assessment = {
  kind: 'not_assessed',
  cause: 'insufficient_data',
  reason: 'r',
};

const pair = (
  base: Assessment,
  attempt: Assessment,
  cost = { base: 0.1, attempt: 0.1 },
): AttemptPair => ({
  base: { assessment: base, numbers: numbers(cost.base) },
  attempt: { assessment: attempt, numbers: numbers(cost.attempt) },
});

const five = (base: number, attempt: number): AttemptPair[] =>
  Array.from({ length: 5 }, () => pair(scored(base), scored(attempt)));

const outcomeOf = (pairs: AttemptPair[]) =>
  attemptOutcome({ pairs, threshold: 3, drop: 0.25, costUsd: 0.9 });

// Catches: a wrong reason for a failed check, the base quality taken from outside the attempt's pairs, a not assessed
//   pair counted, a failed replay counted as solved.
describe('attemptOutcome', () => {
  it.each<
    [
      string,
      AttemptPair[],
      {
        failure: string | null;
        quality: number | null;
        baseQuality: number | null;
        assessed: number;
      },
    ]
  >([
    [
      'base 3.4, attempt 3.2 within the allowed drop -> passes',
      five(3.4, 3.2),
      { failure: null, quality: 3.2, baseQuality: 3.4, assessed: 5 },
    ],
    [
      'base 3.4, attempt 3.1 -> below the base',
      five(3.4, 3.1),
      { failure: 'below_base', quality: 3.1, baseQuality: 3.4, assessed: 5 },
    ],
    [
      'attempt 2.9 above the base -> below the threshold',
      five(2.5, 2.9),
      {
        failure: 'below_threshold',
        quality: 2.9,
        baseQuality: 2.5,
        assessed: 5,
      },
    ],
    [
      'two of five assessed -> low coverage',
      [
        ...five(3, 4).slice(0, 2),
        pair(NOT_ASSESSED, scored(4)),
        pair(scored(3), NOT_ASSESSED),
        pair(NOT_ASSESSED, NOT_ASSESSED),
      ],
      { failure: 'low_coverage', quality: 4, baseQuality: 3, assessed: 2 },
    ],
    [
      'a critical error in one task, cheaper -> critical error',
      [
        ...five(3, 4).slice(0, 4),
        pair(scored(3), scored(4, ['Wrong totals.']), {
          base: 0.2,
          attempt: 0.01,
        }),
      ],
      { failure: 'critical_error', quality: 4, baseQuality: 3, assessed: 5 },
    ],
    [
      'the attempt replay without a result -> critical error at quality 0',
      [...five(3, 4).slice(0, 4), pair(scored(3), { kind: 'no_result' })],
      { failure: 'critical_error', quality: 3.2, baseQuality: 3, assessed: 5 },
    ],
    [
      'both replays of a task without a result -> its pair is not assessed',
      [
        ...five(3, 4).slice(0, 4),
        pair({ kind: 'no_result' }, { kind: 'no_result' }),
      ],
      { failure: null, quality: 4, baseQuality: 3, assessed: 4 },
    ],
  ])('%s', (_, pairs, expected) => {
    const outcome = outcomeOf(pairs);

    expect({
      failure: outcome.failure,
      quality: outcome.quality,
      baseQuality: outcome.baseQuality,
      assessed: outcome.assessed,
    }).toEqual({
      ...expected,
      quality:
        expected.quality === null ? null : expect.closeTo(expected.quality),
      baseQuality:
        expected.baseQuality === null
          ? null
          : expect.closeTo(expected.baseQuality),
    });

    expect(outcome.passed).toBe(expected.failure === null);
    expect(outcome.tasks).toBe(5);
  });

  it("sums the replays' numbers over assessed tasks; the attempt's spend stays apart", () => {
    const outcome = outcomeOf([
      pair(scored(3), scored(4), { base: 0.4, attempt: 0.3 }),
      pair(scored(2), scored(4), { base: 0.4, attempt: 0.3 }),
      pair(NOT_ASSESSED, scored(4), { base: 5, attempt: 5 }),
    ]);

    expect(outcome.costUsd).toBe(0.9);

    expect(outcome.attempt).toMatchObject({
      costUsd: 0.6,
      solved: 2,
      costPerSolved: 0.3,
      durationMs: 2000,
      cacheReadTokens: 100,
    });

    expect(outcome.base).toMatchObject({
      costUsd: 0.8,
      solved: 1,
      costPerSolved: 0.8,
    });
  });
});
