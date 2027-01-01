import {
  ComparisonKeySchema,
  CriterionAnswerSchema,
  QualityDimensionSchema,
  type Assessment,
  type CheckAnswer,
  type CheckTask,
  type Comparison,
  type ComparisonKey,
  type ComparisonRow,
  type CriterionAnswer,
  type QualityDimension,
  type RunNumbers,
} from '@overture-os/contracts';
import type { TrainingCheckRow } from '@overture-os/db';

/** An answer once its task, of `criteria` criteria, is assessed: its run has ended and it has its assessment. */
interface AssessedAnswer {
  readonly criteria: number;
  readonly numbers: RunNumbers;
  readonly assessment: Assessment;
}

/** The answers of one task: the version's and the compared one's, `null` without a version to compare with. */
interface Pair {
  readonly version: AssessedAnswer;
  readonly base: AssessedAnswer | null;
}

const { met, unverifiable } = CriterionAnswerSchema.enum;

const isDimension = (key: ComparisonKey): key is QualityDimension =>
  QualityDimensionSchema.safeParse(key).success;

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

const answered = (assessment: Assessment, answer: CriterionAnswer): number =>
  assessment.kind === 'assessed'
    ? assessment.criteria.filter((criterion) => criterion.answer === answer)
        .length
    : 0;

const unverified = ({ criteria, assessment }: AssessedAnswer): number =>
  assessment.kind === 'failed' ? criteria : answered(assessment, unverifiable);

/** What an answer adds to a line; `undefined` — the judge scored no such dimension. */
function valueOf(
  key: ComparisonKey,
  { numbers, assessment }: AssessedAnswer,
): number | undefined {
  if (isDimension(key)) {
    return assessment.kind === 'assessed' ? assessment.scores[key] : undefined;
  }
  if (key === 'criteria') return answered(assessment, met);
  if (key === 'critical') {
    return assessment.kind === 'assessed' ? assessment.critical.length : 0;
  }
  if (key === 'errors') return sum(Object.values(numbers.errors));

  return numbers[key];
}

/** More is better for the criteria and the scores, less for everything else. */
function changeOf(
  key: ComparisonKey,
  difference: number,
): ComparisonRow['change'] {
  if (difference === 0) return null;

  const moreIsBetter = key === 'criteria' || isDimension(key);
  return difference > 0 === moreIsBetter ? 'gain' : 'loss';
}

/** The line of `key` over the tasks: a score is the mean over the tasks both sides have it on, the rest are sums. */
function rowOf(key: ComparisonKey, pairs: readonly Pair[]): ComparisonRow[] {
  const counted = pairs.flatMap(({ version, base }) => {
    const own = valueOf(key, version);
    const other = base === null ? null : valueOf(key, base);
    return own === undefined || other === undefined ? [] : [{ own, other }];
  });

  if (counted.length === 0) return [];

  const share = isDimension(key) ? counted.length : 1;
  const version = sum(counted.map(({ own }) => own)) / share;
  const others = counted.flatMap(({ other }) => other ?? []);
  if (others.length === 0) {
    return [{ key, base: null, version, difference: null, change: null }];
  }

  const base = sum(others) / share;
  const difference = version - base;
  return [
    {
      key,
      base,
      version,
      difference,
      change: changeOf(key, difference),
    },
  ];
}

const assessedAnswer = (
  { numbers, assessment }: CheckAnswer,
  criteria: number,
): AssessedAnswer => {
  if (numbers === null || assessment === null) {
    throw new Error('A comparison is made of a check not assessed yet');
  }

  return { criteria, numbers, assessment };
};

/**
 * Each checked version against the compared one over the tasks of a completed check; `versions` and `compareWith` are
 * their numbers. None when every task is excluded.
 */
export function compareVersions({
  versions,
  compareWith,
  tasks,
}: {
  readonly versions: readonly number[];
  readonly compareWith: number | null;
  readonly tasks: readonly CheckTask[];
}): Comparison[] {
  const counted = tasks
    .filter(({ excluded }) => excluded === null)
    .map(({ criteria, answers }) =>
      answers.map((answer) => assessedAnswer(answer, criteria.length)),
    );

  if (counted.length === 0) return [];

  return versions.map((version, place) => {
    const pairs = counted.map((answers) => ({
      version: answers[place]!,
      base: compareWith === null ? null : answers[versions.length]!,
    }));

    return {
      version,
      tasks: pairs.length,
      criteriaTotal: sum(pairs.map((pair) => pair.version.criteria)),
      unverified: {
        version: sum(pairs.map((pair) => unverified(pair.version))),
        base:
          compareWith === null
            ? null
            : sum(
                pairs.flatMap(({ base }) =>
                  base === null ? [] : unverified(base),
                ),
              ),
      },
      rows: ComparisonKeySchema.options.flatMap((key) => rowOf(key, pairs)),
    };
  });
}

/** The ids of a check's versions in the order of its answers: the compared one goes last. */
export function checkVersionIds({
  versions,
  comparedVersionId,
}: Pick<TrainingCheckRow, 'versions' | 'comparedVersionId'>): string[] {
  return comparedVersionId === null
    ? versions
    : [...versions, comparedVersionId];
}

/**
 * The versions the checks have checked, by id: in at least one of them the version has an assessment on every task not
 * excluded, and there is such a task.
 */
export function checkedVersionIds(
  checks: readonly Pick<
    TrainingCheckRow,
    'versions' | 'comparedVersionId' | 'tasks'
  >[],
): Set<string> {
  return new Set(
    checks.flatMap((check) => {
      const tasks = check.tasks.filter((task) => task.excluded === null);
      return tasks.length === 0
        ? []
        : checkVersionIds(check).filter((_, place) =>
            tasks.every((task) => task.answers[place]?.assessment !== null),
          );
    }),
  );
}
