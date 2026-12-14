import { describe, expect, it } from 'vitest';
import { type AttemptOutcome, attemptGains } from './training';

type Side = AttemptOutcome['attempt'];

const side = (numbers: Partial<Side>): Side => ({
  durationMs: 1000,
  steps: 2,
  modelCalls: 2,
  toolCalls: 1,
  subagents: 0,
  depth: 0,
  inputTokens: 100,
  outputTokens: 10,
  cacheReadTokens: 50,
  cacheWriteTokens: 0,
  costUsd: 1,
  errors: {
    invalidArguments: 0,
    refusals: 0,
    connection: 0,
    limits: 0,
    procedures: 0,
  },
  reAsks: 0,
  solved: 2,
  costPerSolved: 0.5,
  ...numbers,
});

const outcome = (
  attempt: Partial<Side>,
  base: Partial<Side>,
): AttemptOutcome => ({
  assessed: 5,
  tasks: 5,
  passed: true,
  failure: null,
  quality: 3.5,
  baseQuality: 3.4,
  attempt: side(attempt),
  base: side(base),
  costUsd: 0.9,
  threshold: 3,
  drop: 0.25,
});

// Catches: a saving counted from the total cost instead of the cost per solved task, a speedup counted from anything
//   but the duration, a saving reported when a side solved nothing.
describe('attemptGains', () => {
  it.each<
    [string, Partial<Side>, Partial<Side>, ReturnType<typeof attemptGains>]
  >([
    [
      'cheaper per solved task, same total cost, twice as fast',
      { costUsd: 1, costPerSolved: 0.3, durationMs: 500, steps: 9 },
      { costUsd: 1, costPerSolved: 0.4, durationMs: 1000 },
      { tokenSaving: 0, costSaving: 0.25, speedup: 2 },
    ],
    [
      'fewer tokens',
      { inputTokens: 60, outputTokens: 20 },
      { inputTokens: 90, outputTokens: 10 },
      { tokenSaving: 0.2, costSaving: 0, speedup: 1 },
    ],
    [
      'the base solved nothing -> no cost saving',
      { costPerSolved: 0.3 },
      { solved: 0, costPerSolved: null },
      { tokenSaving: 0, costSaving: null, speedup: 1 },
    ],
    [
      'the attempt solved nothing -> no cost saving',
      { solved: 0, costPerSolved: null },
      { costPerSolved: 0.4 },
      { tokenSaving: 0, costSaving: null, speedup: 1 },
    ],
  ])('%s', (_, attempt, base, gains) => {
    const result = attemptGains(outcome(attempt, base));
    expect(result).toEqual({
      tokenSaving:
        gains.tokenSaving === null ? null : expect.closeTo(gains.tokenSaving),
      costSaving:
        gains.costSaving === null ? null : expect.closeTo(gains.costSaving),
      speedup: gains.speedup === null ? null : expect.closeTo(gains.speedup),
    });
  });
});
