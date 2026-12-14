import type { Assessment } from '@overture-os/contracts';

import { assessOne, assessPair, countedOf, testVerdict } from './assessment';

const SCORES = {
  correctness: '4',
  completeness: '3',
  goal_fit: '3',
  grounding: '3',
  requirements: '3',
  completion: '3',
  usefulness: '2',
};

const run = (
  prefix: string,
  change: Record<string, string> = {},
): Record<string, string> => {
  const marks: Record<string, string> = {
    ...SCORES,
    critical: 'none',
    assessable: 'yes',
    reason: 'Fine.',
    ...change,
  };
  return Object.fromEntries(
    Object.entries(marks).map(([key, value]) => [`${prefix}${key}`, value]),
  );
};

const done = (fields: Record<string, unknown>) => ({
  completed: true,
  report: JSON.stringify(fields),
});

// Catches: a mark off the form turned into a score, "n/a" of one answer kept in the other's quality, the sides
//   swapped by the shown order, an ended judge read as an answer.
describe('assessPair', () => {
  it.each([
    [
      'both answers scored; the attempt shown first',
      done({ ...run('first_', { usefulness: '4' }), ...run('second_') }),
      true,
      { base: 3, attempt: 23 / 7 },
    ],
    [
      'the attempt shown second',
      done({ ...run('first_', { usefulness: '4' }), ...run('second_') }),
      false,
      { base: 23 / 7, attempt: 3 },
    ],
    [
      '"n/a" for one answer drops the dimension from both',
      done({
        ...run('first_', { usefulness: 'n/a' }),
        ...run('second_', { correctness: '0' }),
      }),
      true,
      { base: 15 / 6, attempt: 19 / 6 },
    ],
  ])('%s', (_, judge, attemptFirst, quality) => {
    const { base, attempt } = assessPair(judge, null, attemptFirst);
    expect(countedOf(base)?.quality).toBeCloseTo(quality.base);
    expect(countedOf(attempt)?.quality).toBeCloseTo(quality.attempt);
  });

  it.each<[string, { completed: boolean; report: string }, Assessment]>([
    [
      'a score out of the scale',
      done({ ...run('first_', { goal_fit: '5' }), ...run('second_') }),
      {
        kind: 'not_assessed',
        cause: 'no_valid_answer',
        reason: 'The judge gave no valid answer.',
      },
    ],
    [
      'a field missing',
      done({ ...run('first_'), second_reason: 'x' }),
      {
        kind: 'not_assessed',
        cause: 'no_valid_answer',
        reason: 'The judge gave no valid answer.',
      },
    ],
    [
      'not JSON',
      { completed: true, report: 'The first is better.' },
      {
        kind: 'not_assessed',
        cause: 'no_valid_answer',
        reason: 'The judge gave no valid answer.',
      },
    ],
    [
      'the judge ended without an answer',
      { completed: false, report: '' },
      { kind: 'not_assessed', cause: 'judge_ended', reason: 'Model failed.' },
    ],
  ])('%s -> neither side assessed', (_, judge, expected) => {
    expect(assessPair(judge, 'Model failed.', true)).toEqual({
      base: expected,
      attempt: expected,
    });
  });

  it('"not enough data" and a critical error stay with their own answer', () => {
    const { base, attempt } = assessPair(
      done({
        ...run('first_', { assessable: 'no', reason: 'No data.' }),
        ...run('second_', { critical: 'Wrong totals.' }),
      }),
      null,
      false,
    );
    expect(base).toEqual({
      kind: 'not_assessed',
      cause: 'insufficient_data',
      reason: 'No data.',
    });
    expect(attempt).toMatchObject({
      kind: 'assessed',
      critical: ['Wrong totals.'],
    });
  });
});

describe('assessOne', () => {
  it.each<[string, Record<string, string>, Assessment['kind'], string | null]>([
    ['every dimension scored', {}, 'assessed', null],
    [
      'every dimension "n/a" -> not assessed',
      Object.fromEntries(Object.keys(SCORES).map((key) => [key, 'n/a'])),
      'not_assessed',
      'insufficient_data',
    ],
    [
      'not enough data',
      { assessable: 'no' },
      'not_assessed',
      'insufficient_data',
    ],
    [
      'an unknown mark',
      { assessable: 'maybe' },
      'not_assessed',
      'no_valid_answer',
    ],
  ])('%s', (_, change, kind, cause) => {
    const assessment = assessOne(done(run('', change)), null);
    expect(assessment.kind).toBe(kind);
    if (assessment.kind === 'not_assessed')
      expect(assessment.cause).toBe(cause);
  });
});

// A failed or empty replay counts as quality 0 with a critical error; a not assessed answer counts for nobody.
describe('countedOf', () => {
  it.each<[Assessment, { quality: number; critical: number } | null]>([
    [{ kind: 'no_result' }, { quality: 0, critical: 1 }],
    [
      { kind: 'not_assessed', cause: 'start_refused', reason: 'Refused.' },
      null,
    ],
  ])('%j', (assessment, expected) => {
    const counted = countedOf(assessment);
    expect(
      counted === null
        ? null
        : { quality: counted.quality, critical: counted.critical.length },
    ).toEqual(expected);
  });
});

const assessed = (scores: number[], critical: string[] = []): Assessment => ({
  kind: 'assessed',
  scores: {},
  critical,
  quality: scores.reduce((sum, score) => sum + score, 0) / scores.length,
  reason: 'Matches.',
});

describe('testVerdict', () => {
  it.each<[string, Assessment, string, RegExp]>([
    ['scores 4, 3, 3 at threshold 3', assessed([4, 3, 3]), 'passed', /Matches/],
    [
      'a critical error at scores 4',
      assessed([4, 4], ['Invented a refund.']),
      'failed',
      /Invented a refund/,
    ],
    [
      'quality below the threshold',
      assessed([3, 2]),
      'failed',
      /below the threshold/,
    ],
    ['no result', { kind: 'no_result' }, 'failed', /No result/],
    [
      'not enough data',
      { kind: 'not_assessed', cause: 'insufficient_data', reason: 'No logs.' },
      'unchecked',
      /Not enough data: No logs/,
    ],
  ])('%s -> %s', (_, assessment, verdict, reason) => {
    const result = testVerdict(assessment, 3);
    expect(result.verdict).toBe(verdict);
    expect(result.reason).toMatch(reason);
  });
});
