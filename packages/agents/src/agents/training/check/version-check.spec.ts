import fc from 'fast-check';

import { silentLogger } from '@overture-os/common/testing';
import { QualityDimensionSchema, type CheckTask } from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';
import type {
  StepContext,
  StepEffects,
  StepResult,
} from '@overture-os/runtime';

import { VersionCheck } from './version-check';

const CHECK = fixtureId(1);
const AT = new Date('2027-01-01T10:00:00.000Z');

/** The quality of the answer of each version to each task; `null` — its run fails. */
type Qualities = readonly (readonly (number | null)[])[];

interface Child {
  readonly taskId: string;
  readonly parentId: string;
  readonly type: string;
  readonly depth: number;
  readonly stepNo: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly finishedAt: Date | null;
  status: string;
  result: unknown;
  failure: { reason: string; message: string } | null;
  /** The version it runs on. */
  versionId: string;
  prompt: string;
}

const SHOWN_ANSWER =
  /<data source="answer (\d+)" author="[^"]*">\nquality (\d)\n<\/data>/g;

/** A judge that scores each answer it is shown with the quality the answer names. */
function judgeAnswer(prompt: string): string {
  const fields = Array.from(
    prompt.matchAll(SHOWN_ANSWER),
    ([, number, quality = '']) => [
      [`answer_${number}_criterion_1`, 'met: It is there.'],
      ...QualityDimensionSchema.options.map((dimension) => [
        `answer_${number}_${dimension}`,
        quality,
      ]),
      [`answer_${number}_critical`, 'none'],
    ],
  );

  return JSON.stringify(Object.fromEntries(fields.flat()));
}

/** A check of a new agent's tests, the last version the compared one, with the runs and judges it has started. */
function checkOf(qualities: Qualities, closedModel?: string) {
  const ids = qualities[0]!.map((_, index) => `v${index}`);

  const row = {
    id: CHECK,
    trainingId: 'training',
    versions: ids.slice(0, -1),
    comparedVersionId: ids.at(-1)!,
    tasks: qualities.map((_, index): CheckTask => ({
      pastConversationId: null,
      text: `Test ${index}`,
      criteria: ['It is there'],
      excluded: null,
      judgeRunId: null,
      answers: ids.map(() => ({
        runId: null,
        numbers: null,
        assessment: null,
      })),
    })),
  };

  const children: Child[] = [];

  const agent = Object.assign(Object.create(VersionCheck.prototype), {
    launch: {
      caller: {
        agentId: CHECK,
        ownerId: 'owner',
        depth: 1,
        attendance: { kind: 'nobody' },
        trackerTaskIds: [],
      },
    },
    config: { maxDepth: 4 },
    checkRows: {
      find: async () => structuredClone(row),
      update: async (_: string, { tasks }: { tasks: CheckTask[] }) => {
        row.tasks = tasks;
      },
      ofTrainings: async () => [{ check: row }],
    },
    trainingRows: {
      find: async () => ({
        id: 'training',
        agentId: 'agent',
        description: 'Counts errors',
      }),
    },
    agentRows: {
      findVersions: async () =>
        ids.map((id, index) => ({ id, number: index + 1, name: 'Counter' })),
    },
    library: {
      version: async (id: string) => ({
        id,
        kind: 'deep_agent',
        content: { model: `model of ${id}` },
      }),
      resolveBuiltin: async () => ({
        versionId: 'judge',
        name: 'Judge',
        content: { model: 'judge model' },
      }),
    },
    access: {
      model: async (_: string, model: string) =>
        model === closedModel
          ? { kind: 'refused', reason: 'model_not_allowed' }
          : { kind: 'allowed' },
    },
    audit: async () => undefined,
    providers: { readyConnection: async () => ({ kind: 'ready' }) },
    sessions: {
      ensureSession: async (
        { taskId }: { taskId: string },
        start: { prompt: string; run: { version: { id: string } } },
      ) => {
        const child = children.find((each) => each.taskId === taskId)!;
        child.prompt = start.prompt;
        child.versionId = start.run.version.id;
      },
    },
    tasks: { listTree: async () => children },
    messageRows: { runEntryCounts: async () => [] },
    modelCallRows: { listTasks: async () => [] },
    documentRows: { latestReport: async () => undefined },
    conversationRows: { findMany: async () => [] },
    history: { all: async () => [] },
  }) as {
    work(ctx: StepContext, work: { startedAt: number }): Promise<StepResult>;
  };

  const work = () =>
    agent.work(
      {
        taskId: CHECK,
        rootId: 'training',
        ownerId: 'owner',
        stepNo: 1,
        logger: silentLogger,
      } as unknown as StepContext,
      { startedAt: 0 },
    );

  const effects = {
    spawn: async ({ type }: Parameters<StepEffects['spawn']>[0]) => {
      const taskId = fixtureId(children.length + 10);

      children.push({
        taskId,
        parentId: CHECK,
        type,
        depth: 2,
        stepNo: 1,
        createdAt: AT,
        updatedAt: AT,
        finishedAt: AT,
        status: 'queued',
        result: null,
        failure: null,
        versionId: '',
        prompt: '',
      });

      return taskId;
    },
  };

  return {
    row,
    children,
    /** A step cut off before its commit. */
    lostStep: work,
    async step(): Promise<StepResult> {
      const result = await work();
      await result.commit?.(effects as never);
      return result;
    },
    /** Ends the children at work: a run with an answer of its quality or a failure, a judge with its scores. */
    endChildren(): void {
      for (const child of children) {
        if (child.status !== 'queued') continue;

        const test = /"Test (\d+)"|Test (\d+)/.exec(child.prompt);

        const quality =
          child.versionId === 'judge'
            ? undefined
            : qualities[Number(test?.[1] ?? test?.[2])]![
                ids.indexOf(child.versionId)
              ]!;

        if (quality === null) {
          child.status = 'failed';
          child.failure = { reason: 'model_error', message: 'No provider' };
          continue;
        }

        child.status = 'completed';

        child.result = {
          report:
            quality === undefined
              ? judgeAnswer(child.prompt)
              : `quality ${quality}`,
          document: null,
        };
      }
    },
  };
}

/** What the check says of the answer of each version to each task: its score, `null` for a run without an answer. */
const scoresOf = (tasks: readonly CheckTask[]) =>
  tasks.map(({ answers }) =>
    answers.map(({ assessment }) => {
      if (assessment?.kind === 'no_answer') return null;

      return assessment?.kind === 'assessed'
        ? assessment.scores.correctness
        : assessment;
    }),
  );

// Catches: an assessment written to another version than the one whose answer the judge read.
it('each version gets the assessment of its own answer, in whatever order the judge saw them', async () => {
  const qualities = fc.integer({ min: 2, max: 4 }).chain((versions) =>
    fc.array(
      fc.array(fc.option(fc.integer({ min: 0, max: 4 })), {
        minLength: versions,
        maxLength: versions,
      }),
      { minLength: 1, maxLength: 5 },
    ),
  );

  await fc.assert(
    fc.asyncProperty(qualities, async (expected) => {
      const check = checkOf(expected);

      // Runs, judges, assessments.
      for (let left = 3; left > 0; left -= 1) {
        await check.step();
        check.endChildren();
      }

      expect(scoresOf(check.row.tasks)).toEqual(expected);
    }),
  );
});

// Catches: runs or judges started and paid for again after a restart; a comparison sent before the last assessment.
it('a step repeated after a restart starts nothing twice, and the comparison is the result of the last step only', async () => {
  const check = checkOf([[4, 2]]);

  await check.lostStep();
  expect((await check.step()).outcome).toBe('wait');
  expect((await check.step()).outcome).toBe('wait');
  expect(check.children).toHaveLength(2);

  check.endChildren();
  await check.lostStep();
  expect((await check.step()).outcome).toBe('wait');
  expect((await check.step()).outcome).toBe('wait');
  expect(check.children).toHaveLength(3);

  check.endChildren();

  expect(await check.step()).toMatchObject({
    outcome: 'complete',
    result: {
      report: expect.stringContaining('| correctness | 2 | 4 | 2 | gain |'),
    },
  });

  expect(check.children).toHaveLength(3);
});

// Catches: a comparison over a task only some of the versions could run on, and a check that never ends without runs.
it('a version refused its model leaves the task out for every version, and the check ends with the reason', async () => {
  const check = checkOf([[4, 2]], 'model of v1');

  expect(await check.step()).toMatchObject({
    outcome: 'complete',
    result: {
      report: expect.stringContaining(
        'Version 2 could not start: model_not_allowed.',
      ),
    },
  });

  expect(check.children).toEqual([]);
});
