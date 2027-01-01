import {
  ASSESSED_TASKS_MIN,
  type Assessment,
  type AttemptOutcome,
  type RunNumbers,
} from '@overture-os/contracts';

import { countedOf, type Counted } from '../assessment/assessment';

/** One side of a pair: its answer's assessment and its replay's numbers (`null` — no replay ran). */
export interface PairSide {
  readonly assessment: Assessment;
  readonly numbers: RunNumbers | null;
}

/** A pair of an attempt at one position of the round's tasks. */
export interface AttemptPair {
  readonly base: PairSide;
  readonly attempt: PairSide;
}

/** Comparisons of qualities tolerate the rounding of a mean. */
const EPSILON = 1e-9;

type SideNumbers = AttemptOutcome['attempt'];

const mean = (values: readonly number[]): number | null =>
  values.length === 0
    ? null
    : values.reduce((sum, value) => sum + value, 0) / values.length;

const solves = (answer: Counted, threshold: number): boolean =>
  answer.critical.length === 0 && answer.quality + EPSILON >= threshold;

/** A side's numbers summed over its assessed tasks; the depth is the deepest of them. */
function sideNumbers(
  sides: readonly { numbers: RunNumbers; answer: Counted }[],
  threshold: number,
): SideNumbers {
  const sum = (value: (numbers: RunNumbers) => number): number =>
    sides.reduce((total, side) => total + value(side.numbers), 0);

  const errors = (kind: keyof RunNumbers['errors']) =>
    sum((numbers) => numbers.errors[kind]);

  const solved = sides.filter((side) => solves(side.answer, threshold)).length;
  const costUsd = sum((numbers) => numbers.costUsd);
  return {
    durationMs: sum((numbers) => numbers.durationMs),
    steps: sum((numbers) => numbers.steps),
    modelCalls: sum((numbers) => numbers.modelCalls),
    toolCalls: sum((numbers) => numbers.toolCalls),
    subagents: sum((numbers) => numbers.subagents),
    depth: Math.max(0, ...sides.map((side) => side.numbers.depth)),
    inputTokens: sum((numbers) => numbers.inputTokens),
    outputTokens: sum((numbers) => numbers.outputTokens),
    cacheReadTokens: sum((numbers) => numbers.cacheReadTokens),
    cacheWriteTokens: sum((numbers) => numbers.cacheWriteTokens),
    costUsd,
    errors: {
      invalidArguments: errors('invalidArguments'),
      refusals: errors('refusals'),
      connection: errors('connection'),
      limits: errors('limits'),
      procedures: errors('procedures'),
    },
    reAsks: sum((numbers) => numbers.reAsks),
    solved,
    costPerSolved: solved === 0 ? null : costUsd / solved,
  };
}

/**
 * What a pair's two answers count as, or `null` — the pair counts for neither side: an answer is not assessed, or
 * both runs ended without one, which tells nothing about either version.
 */
function countedPair(
  base: Assessment,
  attempt: Assessment,
): { base: Counted; attempt: Counted } | null {
  if (base.kind === 'no_result' && attempt.kind === 'no_result') return null;

  const counted = { base: countedOf(base), attempt: countedOf(attempt) };
  return counted.base === null || counted.attempt === null
    ? null
    : { base: counted.base, attempt: counted.attempt };
}

/** A pair that counts, each side with its replay's numbers, or `null`. */
function assessedPair(pair: AttemptPair) {
  const counted = countedPair(pair.base.assessment, pair.attempt.assessment);
  if (counted === null) return null;
  if (pair.base.numbers === null || pair.attempt.numbers === null) {
    throw new Error('An assessed answer has no replay numbers');
  }

  return {
    base: { answer: counted.base, numbers: pair.base.numbers },
    attempt: { answer: counted.attempt, numbers: pair.attempt.numbers },
  };
}

/**
 * The outcome of an attempt from its decided pairs, the quality threshold, the allowed drop below the base in its
 * pairs and the attempt's spend: the check fails on a critical error, too few assessed tasks, quality below the
 * threshold, or below the base by more than the drop, in that order.
 */
export function attemptOutcome(input: {
  readonly pairs: readonly AttemptPair[];
  readonly threshold: number;
  readonly drop: number;
  readonly costUsd: number;
}): AttemptOutcome {
  const { threshold, drop } = input;

  const assessed = input.pairs
    .map(assessedPair)
    .filter((pair) => pair !== null);

  const quality = mean(assessed.map((pair) => pair.attempt.answer.quality));
  const baseQuality = mean(assessed.map((pair) => pair.base.answer.quality));

  const failure = ((): AttemptOutcome['failure'] => {
    if (assessed.some((pair) => pair.attempt.answer.critical.length > 0)) {
      return 'critical_error';
    }
    if (
      quality === null ||
      baseQuality === null ||
      assessed.length < ASSESSED_TASKS_MIN
    ) {
      return 'low_coverage';
    }
    if (quality + EPSILON < threshold) return 'below_threshold';
    if (quality + EPSILON < baseQuality - drop) return 'below_base';

    return null;
  })();

  return {
    assessed: assessed.length,
    tasks: input.pairs.length,
    passed: failure === null,
    failure,
    quality,
    baseQuality,
    attempt: sideNumbers(
      assessed.map((pair) => pair.attempt),
      threshold,
    ),
    base: sideNumbers(
      assessed.map((pair) => pair.base),
      threshold,
    ),
    costUsd: input.costUsd,
    threshold,
    drop,
  };
}

/**
 * Whether each answer of an attempt's pair is solved, by the threshold of the attempt's outcome; `null` — no outcome
 * yet, or the pair counts for neither side.
 */
export function pairSolved(
  pair: {
    readonly base: Assessment | null;
    readonly attempt: Assessment | null;
  },
  outcome: AttemptOutcome | null,
): { base: boolean; attempt: boolean } | null {
  if (outcome === null || pair.base === null || pair.attempt === null) {
    return null;
  }

  const counted = countedPair(pair.base, pair.attempt);
  if (counted === null) return null;

  return {
    base: solves(counted.base, outcome.threshold),
    attempt: solves(counted.attempt, outcome.threshold),
  };
}
