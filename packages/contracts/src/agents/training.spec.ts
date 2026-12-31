import { describe, expect, it } from 'vitest';

import { costSaving, type AttemptOutcome } from './training';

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

// Catches: a saving counted from the total cost instead of the cost per solved task, a saving reported when a side
//   solved nothing.
describe('costSaving', () => {
  it.each<[string, Partial<Side>, Partial<Side>, number | null]>([
    [
      'cheaper per solved task, same total cost',
      { costUsd: 1, costPerSolved: 0.3 },
      { costUsd: 1, costPerSolved: 0.4 },
      0.25,
    ],
    [
      'the base solved nothing -> no cost saving',
      { costPerSolved: 0.3 },
      { solved: 0, costPerSolved: null },
      null,
    ],
    [
      'the attempt solved nothing -> no cost saving',
      { solved: 0, costPerSolved: null },
      { costPerSolved: 0.4 },
      null,
    ],
  ])('%s', (_, attempt, base, saving) => {
    expect(costSaving(outcome(attempt, base))).toEqual(
      saving === null ? null : expect.closeTo(saving),
    );
  });
});
