import type {
  Assessment,
  CheckView,
  Comparison,
  CriterionAnswer,
  TrainingView,
} from '@overture-os/contracts';

export type CheckTask = CheckView['tasks'][number];
type CheckAnswer = CheckTask['answers'][number];

/** What the tasks of a check are: the tests of a new agent, or the past tasks of an existing one. */
export type TaskKind = 'test' | 'task';

/** A version in a completed check with its comparison: a column of the chart and the block under it. */
export type VersionItem = { check: CheckView; comparison: Comparison };

/** What the reader chose; `null` — nothing yet, so the last item stands. */
export type ChosenItem = { checkId: string; version: number } | null;

const completed = (checks: readonly CheckView[]): CheckView[] =>
  checks.filter((check) => check.status === 'completed');

/** The items in the order of the checks, then of their versions; a stopped or failed check gives none. */
export const itemsOf = (checks: readonly CheckView[]): VersionItem[] =>
  completed(checks).flatMap((check) =>
    check.comparisons.map((comparison) => ({ check, comparison })),
  );

export const shownItem = (
  items: readonly VersionItem[],
  chosen: ChosenItem,
): VersionItem | undefined =>
  items.find(
    ({ check, comparison }) =>
      check.id === chosen?.checkId && comparison.version === chosen.version,
  ) ?? items.at(-1);

/** The places of the items whose tasks are not those of the item before; a check's number is its place from one. */
export const taskBreaks = (
  items: readonly VersionItem[],
  checks: readonly CheckView[],
): number[] =>
  items.flatMap(({ check }, place) => {
    const before = items[place - 1]?.check;
    return before !== undefined &&
      checks
        .slice(before.number, check.number)
        .some(({ tasksChanged }) => tasksChanged)
      ? [place]
      : [];
  });

/** A version by its number; the view holds every version of its checks. */
export const versionOf = (
  view: TrainingView,
  number: number,
): TrainingView['versions'][number] =>
  view.versions.find((version) => version.number === number)!;

/** A version in one check. */
export type Side = { version: number; check: CheckView };

/** The compared version, when there is one, then the version. */
export const sidesOf = ({ check, comparison }: VersionItem): Side[] =>
  [check.compareWith, comparison.version].flatMap((version) =>
    version === null ? [] : [{ version, check }],
  );

/** Every version a check runs, the compared one among them, by number. */
export const checkSides = (check: CheckView): Side[] =>
  [...check.versions, check.compareWith]
    .flatMap((version) => (version === null ? [] : [{ version, check }]))
    .sort((a, b) => a.version - b.version);

/** Every checked version by number, each in its latest completed check. */
export const latestSides = (checks: readonly CheckView[]): Side[] =>
  [
    ...new Map(
      completed(checks)
        .flatMap(checkSides)
        .map((side) => [side.version, side]),
    ).values(),
  ].sort((a, b) => a.version - b.version);

/** A version's answer to one task, in the check it comes from. */
export type TaskSide = CheckAnswer & Pick<Side, 'check'>;

/** The answers to a task: in a side's check it is the task with the same text, and a check may lack it. */
export const taskSides = (
  task: CheckTask,
  sides: readonly Side[],
): TaskSide[] =>
  sides.flatMap(({ version, check }) => {
    const own = check.tasks.includes(task)
      ? task
      : check.tasks.find(({ text }) => text === task.text);

    return (own?.answers ?? [])
      .filter((answer) => answer.version === version)
      .map((answer) => ({ ...answer, check }));
  });

/**
 * The answer to one criterion. A run without an answer meets none and a failed assessment checks none: their one reason
 * stands by the run, not here.
 */
export function criterionAnswer(
  assessment: Assessment | null,
  index: number,
): { answer: CriterionAnswer; reason: string | null } | null {
  switch (assessment?.kind) {
    case undefined:
      return null;
    case 'assessed':
      return assessment.criteria[index] ?? null;
    case 'no_answer':
      return { answer: 'not_met', reason: null };
    case 'failed':
      return { answer: 'unverifiable', reason: null };
  }
}
