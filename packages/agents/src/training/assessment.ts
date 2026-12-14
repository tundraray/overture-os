import {
  type Assessment,
  type QualityDimension,
  QualityDimensionSchema,
  type TestVerdict,
} from '@overture-os/contracts';
import type { Task } from '@overture-os/runtime';

import { reportOf } from '../agent/step/deliver';

const DIMENSIONS = QualityDimensionSchema.options;

const REASON_MAX_CHARS = 1000;

/** The judge's mark of a dimension that does not apply to the task. */
const NOT_APPLICABLE = 'n/a';

const NO_CRITICAL = 'none';

const NO_RESULT_TEXT = 'No result: the run failed or ended without an answer.';

const NO_VALID_ANSWER = 'The judge gave no valid answer.';

/** The answer fields of one shown run, each name after `prefix`. */
function runFields(prefix: string, run: string) {
  return [
    ...DIMENSIONS.map((dimension) => ({
      name: `${prefix}${dimension}`,
      description: `The score of ${run} for ${dimension}: "0" to "4", or "n/a" when it does not apply to the task`,
    })),
    {
      name: `${prefix}critical`,
      description: `The critical errors of ${run}, or "none"`,
    },
    {
      name: `${prefix}assessable`,
      description: `"yes", or "no" when what you see is not enough to assess ${run}`,
    },
    {
      name: `${prefix}reason`,
      description: `Why, about ${run}, in at most two sentences`,
    },
  ];
}

/** The fields of the judge's answer on one shown run. */
export const ONE_ANSWER_FIELDS = runFields('', 'the run');

const FIRST = 'first_';
const SECOND = 'second_';

/** The fields of the judge's answer on two shown runs: each run's fields after `first_` and `second_`. */
export const TWO_ANSWER_FIELDS = [
  ...runFields(FIRST, 'run 1'),
  ...runFields(SECOND, 'run 2'),
];

/** A finished judge as the rules read it. */
export interface JudgeEnd {
  readonly completed: boolean;
  readonly report: string;
}

/** The assessment of an answer of a run that ended without one: it is judged by no judge. */
export const NO_RESULT: Assessment = { kind: 'no_result' };

/** A finished judge's task as the rules read it, and the failure it ended with, if any. */
export function judgeEndOf(judge: Task): {
  readonly end: JudgeEnd;
  readonly failure: string | null;
} {
  const completed = judge.status === 'completed';
  return {
    end: { completed, report: completed ? reportOf(judge.result) : '' },
    failure:
      judge.failure == null
        ? null
        : `The judge ended ${judge.status}: ${judge.failure.message}.`,
  };
}

/** One run's fields as the judge gave them. */
interface RunMarks {
  readonly scores: Partial<Record<QualityDimension, number | 'n/a'>>;
  readonly critical: string[];
  readonly assessable: boolean;
  readonly reason: string;
}

/** The judge's answer as one object of string fields, or `null` when it is not one. */
function fieldsOf(report: string): Record<string, string> | null {
  try {
    const parsed: unknown = JSON.parse(report.trim());
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      return null;
    const entries = Object.entries(parsed);
    return entries.every(([, value]) => typeof value === 'string')
      ? Object.fromEntries(
          entries.map(([key, value]) => [key, (value as string).trim()]),
        )
      : null;
  } catch {
    return null;
  }
}

function marksOf(
  fields: Record<string, string>,
  prefix: string,
): RunMarks | null {
  const scores: RunMarks['scores'] = {};
  for (const dimension of DIMENSIONS) {
    const value = fields[`${prefix}${dimension}`];
    if (value === NOT_APPLICABLE) scores[dimension] = NOT_APPLICABLE;
    else if (value !== undefined && /^[0-4]$/.test(value))
      scores[dimension] = Number(value);
    else return null;
  }
  const critical = fields[`${prefix}critical`];
  const assessable = fields[`${prefix}assessable`];
  const reason = fields[`${prefix}reason`];
  if (
    critical === undefined ||
    critical === '' ||
    (assessable !== 'yes' && assessable !== 'no') ||
    reason === undefined ||
    reason === ''
  )
    return null;
  return {
    scores,
    critical: critical.toLowerCase() === NO_CRITICAL ? [] : [critical],
    assessable: assessable === 'yes',
    reason: reason.slice(0, REASON_MAX_CHARS),
  };
}

/** An answer's assessment from its marks, counting only the dimensions in `counted`. */
function assessmentOf(
  marks: RunMarks,
  counted: readonly QualityDimension[],
): Assessment {
  if (!marks.assessable)
    return {
      kind: 'not_assessed',
      cause: 'insufficient_data',
      reason: marks.reason,
    };
  const scores: Partial<Record<QualityDimension, number>> = {};
  for (const dimension of counted) {
    const score = marks.scores[dimension];
    if (typeof score === 'number') scores[dimension] = score;
  }
  const values = Object.values(scores);
  // No dimension applies: nothing to assess the answer by.
  if (values.length === 0)
    return {
      kind: 'not_assessed',
      cause: 'insufficient_data',
      reason: marks.reason,
    };
  return {
    kind: 'assessed',
    scores,
    critical: marks.critical,
    quality: values.reduce((sum, score) => sum + score, 0) / values.length,
    reason: marks.reason,
  };
}

function notAssessed(judge: JudgeEnd, failure: string | null): Assessment {
  return judge.completed
    ? {
        kind: 'not_assessed',
        cause: 'no_valid_answer',
        reason: NO_VALID_ANSWER,
      }
    : {
        kind: 'not_assessed',
        cause: 'judge_ended',
        reason: failure ?? NO_VALID_ANSWER,
      };
}

/** The assessment of the one answer a judge was shown; any end or answer off the form leaves it not assessed. */
export function assessOne(judge: JudgeEnd, failure: string | null): Assessment {
  const fields = judge.completed ? fieldsOf(judge.report) : null;
  const marks = fields === null ? null : marksOf(fields, '');
  return marks === null
    ? notAssessed(judge, failure)
    : assessmentOf(marks, DIMENSIONS);
}

/**
 * The assessments of a pair's two answers, mapped back to base and attempt by the order they were shown in. A
 * dimension marked "n/a" for either answer counts for neither.
 */
export function assessPair(
  judge: JudgeEnd,
  failure: string | null,
  attemptFirst: boolean,
): { base: Assessment; attempt: Assessment } {
  const fields = judge.completed ? fieldsOf(judge.report) : null;
  const first = fields === null ? null : marksOf(fields, FIRST);
  const second = fields === null ? null : marksOf(fields, SECOND);
  if (first === null || second === null) {
    const none = notAssessed(judge, failure);
    return { base: none, attempt: none };
  }
  const counted = DIMENSIONS.filter(
    (dimension) =>
      first.scores[dimension] !== NOT_APPLICABLE &&
      second.scores[dimension] !== NOT_APPLICABLE,
  );
  const [attempt, base] = attemptFirst ? [first, second] : [second, first];
  return {
    base: assessmentOf(base, counted),
    attempt: assessmentOf(attempt, counted),
  };
}

/** An assessment counted in quality: an assessed answer, or no result at quality 0 with its critical error. */
export interface Counted {
  readonly quality: number;
  readonly critical: readonly string[];
}

type Answered = Exclude<Assessment, { kind: 'not_assessed' }>;

function countedAnswer(assessment: Answered): Counted {
  return assessment.kind === 'assessed'
    ? assessment
    : { quality: 0, critical: [NO_RESULT_TEXT] };
}

/** What an assessment counts as; `null` — not assessed, so its pair counts for neither side. */
export function countedOf(assessment: Assessment): Counted | null {
  return assessment.kind === 'not_assessed' ? null : countedAnswer(assessment);
}

/** A test's verdict from its answer's assessment: passed with no critical error and quality at the threshold. */
export function testVerdict(
  assessment: Assessment,
  threshold: number,
): { verdict: TestVerdict; reason: string } {
  if (assessment.kind === 'not_assessed')
    return {
      verdict: 'unchecked',
      reason:
        assessment.cause === 'insufficient_data'
          ? `Not enough data: ${assessment.reason}`
          : assessment.reason,
    };
  const { quality, critical } = countedAnswer(assessment);
  if (critical.length > 0)
    return {
      verdict: 'failed',
      reason: `Critical error: ${critical.join('; ')}`,
    };
  if (quality < threshold)
    return {
      verdict: 'failed',
      reason: `Quality ${quality.toFixed(2)} is below the threshold ${threshold}.`,
    };
  return {
    verdict: 'passed',
    reason: assessment.kind === 'assessed' ? assessment.reason : '',
  };
}
