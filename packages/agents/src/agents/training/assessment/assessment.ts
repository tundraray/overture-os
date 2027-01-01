import {
  CriterionAnswerSchema,
  QualityDimensionSchema,
  type Assessment,
  type QualityDimension,
  type TestVerdict,
} from '@overture-os/contracts';
import type { Task } from '@overture-os/runtime';

import { reportOf } from '../../../session';
import { jsonObjectOf } from '../../../shared';
import { failureTextOf } from '../../../tools';

const DIMENSIONS = QualityDimensionSchema.options;

const REASON_MAX_CHARS = 1000;

/** The judge's mark of a dimension that does not apply to the task. */
const NOT_APPLICABLE = 'n/a';

/** The judge names no critical error: `none`, with a remark or a full stop after it or without. */
const NO_CRITICAL = /^none\s*(?:[.,;:!(–—-]|$)/i;

const NO_VALID_ANSWER = 'The judge gave no valid answer.';

/** What the judge says of one criterion. */
type CriterionResult = Extract<
  Assessment,
  { kind: 'assessed' }
>['criteria'][number];

const { not_met: notMet, unverifiable } = CriterionAnswerSchema.enum;

const criterionField = (answer: number, criterion: number): string =>
  `answer_${answer}_criterion_${criterion}`;

const dimensionField = (answer: number, dimension: QualityDimension): string =>
  `answer_${answer}_${dimension}`;

const criticalField = (answer: number): string => `answer_${answer}_critical`;

const upTo = (count: number): number[] =>
  Array.from({ length: count }, (_, index) => index + 1);

/** The fields a judge answers with on `answers` shown answers to a task of `criteria` criteria. */
export function judgeFields(answers: number, criteria: number) {
  return upTo(answers).flatMap((answer) => [
    ...upTo(criteria).map((criterion) => ({
      name: criterionField(answer, criterion),
      description: `Whether answer ${answer} meets criterion ${criterion}: "met", "not_met" or "unverifiable", a colon and the reason in one sentence`,
    })),
    ...DIMENSIONS.map((dimension) => ({
      name: dimensionField(answer, dimension),
      description: `The score of answer ${answer} for ${dimension}: "0" to "4", or "${NOT_APPLICABLE}" when it does not apply to the task`,
    })),
    {
      name: criticalField(answer),
      description: `The critical errors of answer ${answer} the criteria do not name, or "${NO_CRITICAL}"`,
    },
  ]);
}

/** Why a finished task has no report, in words. */
export function endedWithout(subject: string, task: Task): string {
  return task.failure === null
    ? `${subject} ended ${task.status} without an answer.`
    : `${subject} ended ${task.status}: ${failureTextOf(task.failure.message)}`;
}

/** The judge's answer as one object of string fields, or `null` when it is not one. */
function fieldsOf(report: string): Record<string, string> | null {
  const parsed = jsonObjectOf(report.trim());
  if (parsed === null) return null;

  const entries = Object.entries(parsed);
  return entries.every(([, value]) => typeof value === 'string')
    ? Object.fromEntries(
        entries.map(([key, value]) => [key, (value as string).trim()]),
      )
    : null;
}

/** The criterion's word and reason; `null` — not of the form the field asks for. */
function criterionOf(value: string | undefined): CriterionResult | null {
  const [, word, reason] = /^(\w+)\s*:\s*(.*\S)/s.exec(value ?? '') ?? [];
  const answer = CriterionAnswerSchema.safeParse(word);
  return answer.success && reason !== undefined
    ? { answer: answer.data, reason: reason.slice(0, REASON_MAX_CHARS) }
    : null;
}

/** The assessment of the shown answer number `answer`; `null` — a field is missing or says something else. */
function shownAnswer(
  fields: Record<string, string>,
  answer: number,
  criteria: number,
): Assessment | null {
  const met = upTo(criteria).flatMap(
    (criterion) => criterionOf(fields[criterionField(answer, criterion)]) ?? [],
  );

  const critical = fields[criticalField(answer)];
  if (met.length < criteria || critical === undefined || critical === '') {
    return null;
  }

  const scores: Partial<Record<QualityDimension, number>> = {};

  for (const dimension of DIMENSIONS) {
    const value = fields[dimensionField(answer, dimension)] ?? '';
    if (value === NOT_APPLICABLE) continue;
    if (!/^[0-4]$/.test(value)) return null;

    scores[dimension] = Number(value);
  }

  return {
    kind: 'assessed',
    criteria: met,
    critical: NO_CRITICAL.test(critical) ? [] : [critical],
    scores,
  };
}

/**
 * The assessments a finished judge gave to the `answers` it was shown, in the order shown. One field off the form or a
 * judge that did not finish leaves all of them not assessed for one reason.
 */
export function assessmentsOf(
  judge: Task,
  answers: number,
  criteria: number,
): Assessment[] {
  const completed = judge.status === 'completed';
  const fields = completed ? fieldsOf(reportOf(judge.result)) : null;

  const assessed =
    fields === null
      ? []
      : upTo(answers).flatMap(
          (answer) => shownAnswer(fields, answer, criteria) ?? [],
        );

  if (assessed.length === answers) return assessed;

  const reason = completed ? NO_VALID_ANSWER : endedWithout('The judge', judge);
  return upTo(answers).map(() => ({ kind: 'failed', reason }));
}

/** A test's verdict from the assessment of its answer. */
export function testVerdict(assessment: Assessment): TestVerdict {
  if (assessment.kind === 'no_answer') return 'failed';
  if (assessment.kind === 'failed') return 'unchecked';

  const { criteria, critical } = assessment;
  if (
    critical.length > 0 ||
    criteria.some((criterion) => criterion.answer === notMet)
  ) {
    return 'failed';
  }

  return criteria.some((criterion) => criterion.answer === unverifiable)
    ? 'unchecked'
    : 'passed';
}
