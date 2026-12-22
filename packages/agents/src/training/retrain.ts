import type { Logger } from '@overture-os/common';
import {
  ASSESSED_TASKS_MIN,
  TRAINER_TOOLS,
  TRAINING_GOAL_MAX,
} from '@overture-os/contracts';
import type {
  AgentsRepository,
  ConversationsRepository,
  ConversationTasksRepository,
  RuntimeModelCallsRepository,
  SettingsRepository,
  TrainingsRepository,
} from '@overture-os/db';
import { z } from 'zod';

import type { AccessGate } from '../access-gate';
import type { History } from '../session/history';
import type { InCommitAgentTool, ToolRunResult } from '../tools/tool';
import type { ToolRegistry } from '../tools/tool-registry';
import { POOL_TASKS } from './pool';
import {
  type RoundTasks,
  roundTasks,
  selfLearningSettings,
} from './training-reads';

/** The trainer's tool that starts a new round of a training (trainer-continue design-server.md, KD-4). */
export const RETRAIN_TOOL = TRAINER_TOOLS[6];

const NoArgsSchema = z.object({});
type NoArgs = z.infer<typeof NoArgsSchema>;

/** What `retrain` reads before its commit: the new round's tasks and goal. */
interface NewRound {
  readonly tasks: RoundTasks;
  readonly goal: string | null;
}

/**
 * `retrain`, the start of a training's next round (trainer-continue design-server.md, KD-4, Flow 1). Before the
 * commit it chooses the round's past tasks by the start's rule on as many places as the settings give, and takes the
 * user's last message as the round's goal. In the commit of its step it writes the agent's active version as the
 * round's base, the goal, the tasks with no replay yet, an empty end of the new round, the round's number one up and
 * its start now, and the trainer's pool anew with the first task done; the attempts of earlier rounds stay. It refuses
 * in a test run, while the latest round has no end, once the agent is deleted and with fewer past tasks than a check
 * needs; then nothing changes. The model is shown it only once the latest round has its end (`Trainer.offeredDeclaration`).
 */
export function createRetrainTool(deps: {
  readonly trainingRows: Pick<TrainingsRepository, 'find' | 'startRound'>;
  readonly agentRows: Pick<AgentsRepository, 'findAny'>;
  readonly conversationRows: Pick<
    ConversationsRepository,
    'pastTasks' | 'serversCalled'
  >;
  readonly sessionTaskRows: Pick<ConversationTasksRepository, 'list' | 'write'>;
  readonly modelCallRows: Pick<RuntimeModelCallsRepository, 'sumRuns'>;
  readonly settingsRows: Pick<SettingsRepository, 'read'>;
  readonly history: Pick<History, 'after' | 'lastMessage'>;
  readonly access: Pick<AccessGate, 'tools'>;
  readonly registry: Pick<ToolRegistry, 'declaredMcpTools'>;
  readonly logger: Logger;
}): InCommitAgentTool<NoArgs, NewRound | null> {
  const logger = deps.logger.child({ service: 'agents.trainer-tools' });
  return {
    name: RETRAIN_TOOL,
    description:
      "Start a new round of this training when the user asks to train the agent again: its base is the active version of the agent, its goal is the user's last message, and past tasks of the agent are chosen anew. The platform replays them on the base; then review the runs and propose attempts again. Returns the number of chosen past tasks.",
    argsSchema: NoArgsSchema,
    mode: 'in_commit',
    // The access gate is asked here, before the commit holds a connection.
    async prepare({ caller }) {
      const row = await deps.trainingRows.find(caller.agentId);
      if (row?.agentId == null || row.description !== null) return null;
      const { trainingPastTasks } = await selfLearningSettings(
        deps.settingsRows,
      );
      const [tasks, last] = await Promise.all([
        roundTasks(deps, caller.ownerId, row.agentId, trainingPastTasks),
        deps.history.lastMessage(row.id),
      ]);
      return {
        tasks,
        goal:
          last?.kind === 'user_message'
            ? last.content.text.trim().slice(0, TRAINING_GOAL_MAX) || null
            : null,
      };
    },
    async execute({ caller, callId, prepared }) {
      const row = await deps.trainingRows.find(caller.agentId);
      if (row === undefined)
        throw new Error(`Trainer ${caller.agentId} has no training row`);
      const refused = (text: string): ToolRunResult => {
        logger.info('retrain refused', {
          trainingId: row.id,
          callId,
          reason: text,
        });
        return { kind: 'refused', reason: 'not_allowed', text };
      };
      if (row.description !== null || row.agentId === null)
        return refused('Only a training starts a new round.');
      if ((row.roundEnds[row.round - 1] ?? null) === null)
        return refused(
          'The review of this round is still running: a new round starts only after it ends.',
        );
      const agent = await deps.agentRows.findAny(row.agentId);
      if (agent === undefined || agent.deletedAt !== null)
        return refused('The agent was deleted: no new round can start.');
      if (
        prepared == null ||
        prepared.tasks.baseReplays.length < ASSESSED_TASKS_MIN
      )
        return refused(
          `The agent has fewer than ${ASSESSED_TASKS_MIN} past tasks to replay: no new round can start.`,
        );
      const { tasks, goal } = prepared;
      await deps.trainingRows.startRound(row.id, {
        baseVersionId: agent.versionId,
        goal,
        baseReplays: tasks.baseReplays,
        roundEnds: [...row.roundEnds, null],
      });
      const pool = await deps.sessionTaskRows.list(row.id);
      await deps.sessionTaskRows.write(row.id, {
        written: POOL_TASKS,
        deleted: pool
          .map((task) => task.number)
          .filter((number) => number > POOL_TASKS.length),
        lastNumber: POOL_TASKS.length,
      });
      logger.info('training round started', {
        trainingId: row.id,
        agentId: row.agentId,
        ownerId: caller.ownerId,
        round: row.round + 1,
        baseVersionId: agent.versionId,
        goalChars: goal?.length ?? 0,
        tasks: tasks.baseReplays.length,
        failedTasks: tasks.failed,
        reAskedTasks: tasks.reAsked,
        callId,
      });
      return {
        kind: 'done',
        outcome: 'success',
        text: `Round ${row.round + 1} started on version ${agent.version} with ${tasks.baseReplays.length} past tasks to replay.`,
      };
    },
  };
}
