import type { Logger } from '@overture-os/common';
import { SessionTaskStatusSchema, TRAINER_TOOLS } from '@overture-os/contracts';
import type {
  AgentsRepository,
  ConversationsRepository,
  ConversationTasksRepository,
  TrainingsRepository,
} from '@overture-os/db';
import { z } from 'zod';

import type { AccessGate } from '../access-gate';
import type { InCommitAgentTool, ToolRunResult } from '../tools/tool';
import type { ToolRegistry } from '../tools/tool-registry';
import { POOL_TASKS } from './pool';
import { PROPOSAL_TASK } from './trainer-step';
import { COMPARISONS_MAX, comparisonsOf, pastTaskIds } from './training-reads';

/** The trainer's tool that starts a new round of a training (trainer-continue design-server.md, KD-4). */
export const RETRAIN_TOOL = TRAINER_TOOLS[6];

const NoArgsSchema = z.object({});
type NoArgs = z.infer<typeof NoArgsSchema>;

/**
 * `retrain`, the start of a training's next round (trainer-continue design-server.md, KD-4, Flow 1). Before the
 * commit it picks up to five newest past tasks by the start's rule; in the commit of its step it writes the agent's
 * active version as the round's base, those tasks as the new comparisons, no proposed version and no activation,
 * the round's number one up and its start now, and the trainer's pool anew with the first task done. It refuses in a
 * test run, while the round's review runs (task 4 open), once the agent is deleted and without a past task to
 * compare; then nothing changes. The model is shown it only after the review (`Trainer.offeredDeclaration`).
 */
export function createRetrainTool(deps: {
  readonly trainingRows: Pick<TrainingsRepository, 'find' | 'startRound'>;
  readonly agentRows: Pick<AgentsRepository, 'findAny'>;
  readonly conversationRows: Pick<
    ConversationsRepository,
    'pastTasks' | 'serversCalled'
  >;
  readonly sessionTaskRows: Pick<ConversationTasksRepository, 'list' | 'write'>;
  readonly access: Pick<AccessGate, 'tools'>;
  readonly registry: Pick<ToolRegistry, 'declaredMcpTools'>;
  readonly logger: Logger;
}): InCommitAgentTool<NoArgs, readonly string[]> {
  const logger = deps.logger.child({ service: 'agents.trainer-tools' });
  return {
    name: RETRAIN_TOOL,
    description:
      'Start a new round of this training when the employee asks to train the agent again: its base is the active version of the agent, and up to five newest past tasks of the agent are chosen anew. Then do tasks 2, 3 and 4 of your list again. Returns the number of chosen past tasks.',
    argsSchema: NoArgsSchema,
    mode: 'in_commit',
    // The access gate is asked here, before the commit holds a connection.
    async prepare({ caller }) {
      const row = await deps.trainingRows.find(caller.rootId);
      if (row?.agentId == null || row.description !== null) return [];
      return (await pastTaskIds(deps, caller.ownerId, row.agentId)).slice(
        0,
        COMPARISONS_MAX,
      );
    },
    async execute({ caller, callId, prepared }) {
      const row = await deps.trainingRows.find(caller.rootId);
      if (row === undefined)
        throw new Error(`Training tree ${caller.rootId} has no training row`);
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
      const proposal = (await deps.sessionTaskRows.list(row.id)).find(
        (task) => task.number === PROPOSAL_TASK,
      );
      if (proposal?.status !== SessionTaskStatusSchema.enum.completed)
        return refused(
          'The review of this round is still running: finish tasks 2, 3 and 4 first.',
        );
      const agent = await deps.agentRows.findAny(row.agentId);
      if (agent === undefined || agent.deletedAt !== null)
        return refused('The agent was deleted: no new round can start.');
      const compared = prepared ?? [];
      if (compared.length === 0)
        return refused(
          'The agent has no past tasks to compare: no new round can start.',
        );
      await deps.trainingRows.startRound(row.id, {
        baseVersionId: agent.versionId,
        comparisons: comparisonsOf(compared),
      });
      await deps.sessionTaskRows.write(row.id, {
        written: POOL_TASKS,
        deleted: [],
        lastNumber: POOL_TASKS.length,
      });
      logger.info('training round started', {
        trainingId: row.id,
        agentId: row.agentId,
        ownerId: caller.ownerId,
        round: row.round + 1,
        baseVersionId: agent.versionId,
        comparisons: compared.length,
        callId,
      });
      return {
        kind: 'done',
        outcome: 'success',
        text: `Round ${row.round + 1} started on version ${agent.version} with ${compared.length} past tasks to compare.`,
      };
    },
  };
}
