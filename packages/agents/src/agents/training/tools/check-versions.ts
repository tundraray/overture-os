import { z } from 'zod';

import type { Logger } from '@overture-os/common';
import {
  CHECK_VERSIONS_TOOL,
  CriteriaSchema,
  JUDGE_BUILTIN_KEY,
  trainerRunDescription,
  TRAINING_CHECK_TASK_TYPE,
  type CheckTask,
} from '@overture-os/contracts';
import type {
  AgentsRepository,
  ConversationsRepository,
  TrainingChecksRepository,
  TrainingsRepository,
} from '@overture-os/db';

import type { Sessions } from '../../../session';
import type { AccessAudit } from '../../../shared';
import {
  auditStartRefusal,
  resolveStart,
  startLogFields,
  type StartDeps,
  type StartResolution,
} from '../../../start';
import {
  refused,
  refuseStart,
  startChild,
  WAITING_RULE,
  type InCommitAgentTool,
  type ToolRefusal,
} from '../../../tools';
import {
  earlierCriteria,
  trainedAgent,
  trainingHistory,
  type TrainedAgent,
} from '../training-reads';

const versionNumber = z.number().int().positive();

const CheckArgsSchema = z.object({
  versions: z
    .array(versionNumber)
    .min(1)
    .refine((numbers) => new Set(numbers).size === numbers.length, {
      error: 'name each version once',
    })
    .describe('The numbers of the versions to check'),
  compareWith: versionNumber
    .nullable()
    .describe(
      'The number of the version to compare them with, usually the active one; null — compare with nothing. It runs on the same tasks',
    ),
  tasks: z
    .array(
      z.object({
        conversation: z
          .uuid()
          .describe('The id of a past task, as past_tasks lists it'),
        criteria: CriteriaSchema.optional().describe(
          'What a good answer to this task must hold: each one checkable statement about the substance of the answer, equally fit for every version. A task checked before keeps its criteria, so leave them out',
        ),
      }),
    )
    .refine(
      (tasks) =>
        new Set(tasks.map((task) => task.conversation)).size === tasks.length,
      { error: 'name each past task once' },
    )
    .optional()
    .describe(
      'The past tasks to run the versions on. Leave it out for a new agent: its tasks are the tests of the confirmed plan',
    ),
});

type CheckArgs = z.infer<typeof CheckArgsSchema>;

/** The tasks of a check and the numbers of those that keep the criteria of an earlier check. */
interface CheckedTasks {
  readonly tasks: readonly Pick<
    CheckTask,
    'pastConversationId' | 'text' | 'criteria'
  >[];
  readonly kept: readonly number[];
}

/** What `prepare` hands `execute`: the built-in judge, whose version the check's conversation is written with. */
interface PreparedCheck {
  readonly resolution: StartResolution;
  readonly startedAt: number;
}

export interface CheckVersionsDeps extends StartDeps {
  readonly trainingRows: Pick<TrainingsRepository, 'find' | 'ofAgent'>;
  readonly checkRows: Pick<TrainingChecksRepository, 'insert' | 'ofTrainings'>;
  readonly agentRows: Pick<
    AgentsRepository,
    'findAny' | 'visibleVersions' | 'findVersions'
  >;
  readonly conversationRows: Pick<ConversationsRepository, 'findMany'>;
  readonly sessions: Pick<Sessions, 'ensureSession'>;
  readonly audit: AccessAudit;
  readonly maxDepth: number;
  readonly logger: Logger;
}

/**
 * The tasks of a check: the tests of the plan of a new agent, or the past tasks the call names, each with the criteria
 * of its earlier check or else those of the call.
 */
async function tasksOf(
  deps: CheckVersionsDeps,
  { training }: TrainedAgent,
  ownerId: string,
  named: CheckArgs['tasks'],
): Promise<CheckedTasks | ToolRefusal> {
  if (training.plan !== null) {
    return named === undefined
      ? {
          tasks: training.plan.tests.map(({ task, criteria }) => ({
            pastConversationId: null,
            text: task,
            criteria,
          })),
          kept: [],
        }
      : refused(
          'tasks: a new agent is checked on the tests of its confirmed plan; leave tasks out.',
        );
  }
  if (named === undefined || named.length === 0) {
    return refused('tasks: name at least one past task of the agent.');
  }

  const [history, rows] = await Promise.all([
    trainingHistory(deps, training.agentId, ownerId),
    deps.conversationRows.findMany(named.map((task) => task.conversation)),
  ]);

  const ran = await deps.agentRows.findVersions(
    rows.map((row) => row.agentVersionId),
  );

  const ofAgent = new Set(
    ran
      .filter((version) => version.agentId === training.agentId)
      .map((version) => version.id),
  );

  const earlier = earlierCriteria(history.checks);
  const tasks: CheckedTasks['tasks'][number][] = [];
  const kept: number[] = [];

  for (const [index, { conversation, criteria }] of named.entries()) {
    const number = index + 1;
    const row = rows.find((each) => each.id === conversation);
    if (row === undefined || !ofAgent.has(row.agentVersionId)) {
      return refused(`tasks: task ${number} is not a past task of the agent.`);
    }

    const before = earlier.get(conversation);
    const used = before ?? criteria;
    if (used === undefined) {
      return refused(
        `tasks: task ${number} has no criteria and was not checked before.`,
      );
    }
    if (before !== undefined) kept.push(number);

    tasks.push({
      pastConversationId: conversation,
      text: null,
      criteria: used,
    });
  }

  return { tasks, kept };
}

/**
 * `check_versions`: starts a check of versions as a background child of the trainer, with its row in the same commit.
 * The check runs each version on each task, has a judge assess the answers and ends with the comparison as its report.
 */
export function createCheckVersionsTool(
  deps: CheckVersionsDeps,
): InCommitAgentTool<CheckArgs, PreparedCheck> {
  const logger = deps.logger.child({ service: 'agents.trainer-tools' });
  return {
    name: CHECK_VERSIONS_TOOL,
    description:
      'Check versions of the agent in the background: each version, and the one to compare with, runs on every task, and one judge per task assesses their answers by the criteria without knowing the versions. Returns the number of the check and its agent id at once; the comparison arrives on its own as a report. Stop a check you no longer need with stop_agent.',
    argsSchema: CheckArgsSchema,
    mode: 'in_commit',
    loggedArgs: ({ versions, compareWith, tasks }) => ({
      versions,
      compareWith,
      conversations: tasks?.map((task) => task.conversation) ?? null,
    }),
    prepare: async ({ caller }) => ({
      startedAt: Date.now(),
      resolution: await resolveStart(
        {
          ownerId: caller.ownerId,
          source: { kind: 'builtin', builtinKey: JUDGE_BUILTIN_KEY },
          callerModel: null,
        },
        deps,
      ),
    }),
    async execute({ args, caller, callId, effects, prepared }) {
      const trained = await trainedAgent(deps, caller);
      if ('kind' in trained) return trained;

      const { training } = trained;
      const { versions, compareWith } = args;
      if (compareWith !== null && versions.includes(compareWith)) {
        return refused(
          `compareWith: version ${compareWith} is among the checked versions.`,
        );
      }

      const visible = await deps.agentRows.visibleVersions(
        training.agentId,
        caller.ownerId,
      );

      const idOf = new Map(visible.map(({ number, id }) => [number, id]));

      const numbers =
        compareWith === null ? versions : [...versions, compareWith];

      const missing = numbers.find((number) => !idOf.has(number));
      if (missing !== undefined) {
        return refused(`There is no version ${missing} of the agent.`);
      }

      const checked = await tasksOf(deps, trained, caller.ownerId, args.tasks);
      if ('kind' in checked) return checked;

      const { resolution } = prepared;

      const entry = {
        ownerId: caller.ownerId,
        rootId: caller.rootId,
        parentId: caller.agentId,
        source: 'builtin' as const,
        resolution,
        startedAt: prepared.startedAt,
      };

      if (resolution.kind === 'refused') {
        await auditStartRefusal(deps.audit, resolution);
        return refuseStart(logger, entry, resolution);
      }

      const { tasks, kept } = checked;
      const earlier = await deps.checkRows.ofTrainings([training.id]);

      const description = trainerRunDescription({
        kind: 'check',
        check: earlier.length + 1,
      });

      const checkId = await startChild(
        deps,
        { effects, caller, callId },
        {
          run: resolution.run,
          type: TRAINING_CHECK_TASK_TYPE,
          prompt: description,
          description,
        },
      );

      await deps.checkRows.insert({
        id: checkId,
        trainingId: training.id,
        versions: versions.map((number) => idOf.get(number)!),
        comparedVersionId: compareWith === null ? null : idOf.get(compareWith)!,
        tasks: tasks.map((task) => ({
          ...task,
          excluded: null,
          judgeRunId: null,
          answers: numbers.map(() => ({
            runId: null,
            numbers: null,
            assessment: null,
          })),
        })),
      });

      logger.info('version check started', {
        ...startLogFields({ ...entry, agentId: checkId, refusal: null }),
        trainingId: training.id,
        versions,
        compareWith,
        tasks: tasks.length,
        keptCriteria: kept,
        callId,
      });

      return {
        kind: 'done',
        outcome: 'success',
        childAgentId: checkId,
        text: [
          `${description} started in the background, agent id ${checkId}: ${numbers.length * tasks.length} runs.`,
          ...(kept.length === 0
            ? []
            : [
                `Tasks ${kept.join(', ')} keep the criteria of their earlier check.`,
              ]),
          WAITING_RULE,
        ].join(' '),
      };
    },
  };
}
