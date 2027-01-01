import type { CriterionAnswer, TestVerdict } from '@overture-os/contracts';
import type { Task } from '@overture-os/runtime';

import { assessmentsOf, testVerdict } from './assessment';

const SCORES = {
  correctness: '4',
  completeness: '3',
  goal_fit: '3',
  grounding: '3',
  requirements: '3',
  completion: '3',
  usefulness: 'n/a',
};

/** The judge's fields of one shown answer to a task of one criterion. */
const answer = (number: number, change: Record<string, string> = {}) =>
  Object.fromEntries(
    Object.entries({
      criterion_1: 'met: It counts all errors.',
      ...SCORES,
      critical: 'none',
      ...change,
    }).map(([key, value]) => [`answer_${number}_${key}`, value]),
  );

const judge = (fields: Record<string, unknown>) =>
  ({
    status: 'completed',
    result: { report: JSON.stringify(fields), document: null },
    failure: null,
  }) as unknown as Task;

const UNASSESSED = {
  kind: 'failed',
  reason: 'The judge gave no valid answer.',
};

// Catches: the answers swapped, "n/a" read as a score, a judge's answer off the form counted for some of the answers.
describe('assessmentsOf', () => {
  it('gives each shown answer its own fields', () => {
    const report = judge({
      ...answer(1),
      ...answer(2, {
        criterion_1: 'not_met: It counts half of them.',
        critical: 'It names a wrong file.',
      }),
    });

    expect(assessmentsOf(report, 2, 1)).toMatchObject([
      {
        criteria: [{ answer: 'met', reason: 'It counts all errors.' }],
        critical: [],
        scores: { correctness: 4, completeness: 3 },
      },
      {
        criteria: [{ answer: 'not_met', reason: 'It counts half of them.' }],
        critical: ['It names a wrong file.'],
      },
    ]);

    expect(assessmentsOf(report, 2, 1)[0]).not.toHaveProperty(
      'scores.usefulness',
    );
  });

  it.each([
    ['a criterion without its reason', { criterion_1: 'met' }],
    ['an unknown word', { criterion_1: 'partly: Some of them.' }],
    ['a score off the scale', { correctness: '5' }],
    ['an empty list of critical errors', { critical: '' }],
  ])('leaves every answer not assessed on %s', (_, change) => {
    const report = judge({ ...answer(1), ...answer(2, change) });
    expect(assessmentsOf(report, 2, 1)).toEqual([UNASSESSED, UNASSESSED]);
  });
});

// Catches: a remark after "none" failing a good answer, and a real error that begins with "None" lost.
it.each([
  ['none', []],
  ['None.', []],
  ['none - all fine', []],
  ['None of the totals match', ['None of the totals match']],
])('the critical errors of an answer on "%s"', (critical, expected) => {
  expect(assessmentsOf(judge(answer(1, { critical })), 1, 1)).toMatchObject([
    { critical: expected },
  ]);
});

describe('testVerdict', () => {
  it.each<[TestVerdict, CriterionAnswer[], string[]]>([
    ['passed', ['met', 'met'], []],
    ['unchecked', ['met', 'unverifiable'], []],
    ['failed', ['unverifiable', 'not_met'], []],
    ['failed', ['met'], ['It names a wrong file.']],
  ])('%s with %s and critical errors %s', (verdict, answers, critical) => {
    expect(
      testVerdict({
        kind: 'assessed',
        criteria: answers.map((each) => ({ answer: each, reason: 'So.' })),
        critical,
        scores: {},
      }),
    ).toBe(verdict);
  });

  it('a run without an answer failed the test, a failed assessment left it unchecked', () => {
    const reason = 'So.';
    expect(testVerdict({ kind: 'no_answer', reason })).toBe('failed');
    expect(testVerdict({ kind: 'failed', reason })).toBe('unchecked');
  });
});
