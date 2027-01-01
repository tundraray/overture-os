import {
  checkVersionIds,
  compareVersions,
  testVerdict,
} from '@overture-os/agents';
import {
  TaskStatusSchema,
  type CheckSummary,
  type CheckTask,
  type CheckView,
  type TrainingStatus,
} from '@overture-os/contracts';
import type { StartedCheckRow } from '@overture-os/db';

/** The state of a training or a check from the status of its task. */
export function trainingStatus(taskStatus: string): TrainingStatus {
  const status = TaskStatusSchema.parse(taskStatus);

  switch (status) {
    case 'queued':
    case 'running':
    case 'waiting':
      return 'running';
    default:
      return status;
  }
}

/** What the views of a training's checks are made of. */
export interface CheckFacts {
  /** The checks of the training, oldest first. */
  readonly checks: readonly StartedCheckRow[];
  /** The numbers of their versions by id. */
  readonly numbers: ReadonlyMap<string, number>;
  /** The tasks are the tests of a new agent. */
  readonly testRun: boolean;
}

/** What both views of the check at `index` carry. */
function checkFields({ checks, numbers }: CheckFacts, index: number) {
  const { check, status } = checks[index]!;
  const { comparedVersionId, versions } = check;
  const tasks = check.tasks.filter(({ excluded }) => excluded === null);
  const answers = tasks.flatMap((task) => task.answers);

  return {
    id: check.id,
    number: index + 1,
    status: trainingStatus(status),
    versions: versions.map((id) => numbers.get(id)!),
    compareWith:
      comparedVersionId === null ? null : numbers.get(comparedVersionId)!,
    progress: {
      runs: answers.length,
      runsEnded: answers.filter((answer) => answer.numbers !== null).length,
      tasks: tasks.length,
      tasksAssessed: tasks.filter((task) =>
        task.answers.every((answer) => answer.assessment !== null),
      ).length,
    },
  };
}

/** The checks for their cards: with the tests each version passed once a check of a new agent completes. */
export function checkSummaries(facts: CheckFacts): CheckSummary[] {
  return facts.checks.map(({ check, callId }, index) => {
    const fields = checkFields(facts, index);
    return {
      ...fields,
      callId,
      results:
        facts.testRun && fields.status === 'completed'
          ? checkVersionIds(check).map((id, place) => ({
              version: facts.numbers.get(id)!,
              passed: check.tasks.filter((task) => passedAt(task, place))
                .length,
              total: check.tasks.length,
            }))
          : [],
    };
  });
}

function passedAt({ excluded, answers }: CheckTask, place: number): boolean {
  const assessment = answers[place]?.assessment ?? null;
  return (
    excluded === null &&
    assessment !== null &&
    testVerdict(assessment) === 'passed'
  );
}

/** The checks whole; `textOf` answers with the text of a task, `null` when the reader may not see it. */
export function checkViews(
  facts: CheckFacts,
  textOf: (task: CheckTask) => string | null,
): CheckView[] {
  return facts.checks.map(({ check }, index) => {
    const fields = checkFields(facts, index);
    const versions = checkVersionIds(check).map((id) => facts.numbers.get(id)!);
    const previous = facts.checks[index - 1]?.check.tasks;

    return {
      ...fields,
      tasksChanged:
        previous !== undefined && taskSet(previous) !== taskSet(check.tasks),
      tasks: check.tasks.map((task) => ({
        text: textOf(task),
        excluded: task.excluded,
        criteria: task.criteria,
        answers: task.answers.map(({ runId, numbers, assessment }, place) => ({
          version: versions[place]!,
          conversationId: runId,
          numbers,
          assessment,
          verdict:
            facts.testRun && assessment !== null
              ? testVerdict(assessment)
              : null,
        })),
      })),
      comparisons:
        fields.status === 'completed'
          ? compareVersions({ ...fields, tasks: check.tasks })
          : [],
    };
  });
}

/** The tasks of a check as one value to compare: which they are, in any order. */
const taskSet = (tasks: readonly CheckTask[]): string =>
  JSON.stringify(
    tasks
      .map(({ pastConversationId, text }) => `${pastConversationId ?? text}`)
      .sort(),
  );
