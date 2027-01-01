import {
  DeepAgentContentSchema,
  type DeepAgentContent,
} from '@overture-os/contracts';
import type {
  AgentRecordRow,
  AgentsRepository,
  ConversationsRepository,
  StartedCheckRow,
  TrainingChecksRepository,
  TrainingRow,
  TrainingsRepository,
} from '@overture-os/db';

import type { History } from '../../session';
import type { AccessGate } from '../../shared';
import {
  refused,
  START_TOOLS,
  type ToolCaller,
  type ToolRefusal,
  type ToolRegistry,
} from '../../tools';

/** The options of `ConversationsRepository.pastTasks`. */
type PastTasksOptions = Parameters<ConversationsRepository['pastTasks']>[1];

/** What a read of the past tasks works with. */
interface PastTaskDeps {
  readonly conversationRows: Pick<
    ConversationsRepository,
    'pastTasks' | 'serversCalled'
  >;
  readonly access: Pick<AccessGate, 'tools'>;
  readonly registry: Pick<ToolRegistry, 'declaredMcpTools'>;
}

/** The newest past tasks a read looks through. */
const PAST_TASKS_SCANNED = 50;

/**
 * The ids of the agent's past tasks outside the projects the owner does not see, newest first, whose runs called no MCP
 * tool he has no right to: the tasks of a check and every trainer's read take them by this one rule.
 * A past call names only its server and tool, so the gate is asked of the tool in the server's current list;
 * a tool gone from the list, of a switched-off server, or switched off is not available.
 * `filter` narrows the scan (`ConversationsRepository.pastTasks`): only that conversation when it is one, only the
 * runs of one owner, only the runs that ended in a window. The trainer gives no owner and no
 * window.
 */
export async function pastTaskIds(
  deps: PastTaskDeps,
  ownerId: string,
  agentId: string,
  filter: Omit<PastTasksOptions, 'viewerId' | 'limit'> = {},
): Promise<string[]> {
  const past = await deps.conversationRows.pastTasks(agentId, {
    viewerId: ownerId,
    limit: PAST_TASKS_SCANNED,
    ...filter,
  });

  const [access, calls] = await Promise.all([
    deps.access.tools(ownerId),
    deps.conversationRows.serversCalled(past.map((row) => row.id)),
  ]);

  const listed = await deps.registry.declaredMcpTools([
    ...new Set(calls.map((call) => call.server)),
  ]);

  const available = (call: { server: string; tool: string }): boolean => {
    if (access.kind === 'owner_disabled') return false;

    const tool = listed.find(
      ({ mcp }) => mcp.server === call.server && mcp.tool === call.tool,
    );

    return tool !== undefined && tool.mcp.enabled && access.allows(tool.mcp);
  };

  const denied = new Set(
    calls.filter((call) => !available(call)).map((call) => call.runId),
  );

  return past.map((row) => row.id).filter((id) => !denied.has(id));
}

/** A training with the agent it trains, in its active version. */
export interface TrainedAgent {
  readonly training: TrainingRow & { readonly agentId: string };
  readonly agent: AgentRecordRow;
  readonly content: DeepAgentContent;
}

/**
 * The trainer's training — the row under its id — with the agent it trains; never from the model's arguments. A refusal
 * for the model while a trainer of a new agent has not created it, and once the agent is deleted.
 */
export async function trainedAgent(
  deps: {
    readonly trainingRows: Pick<TrainingsRepository, 'find'>;
    readonly agentRows: Pick<AgentsRepository, 'findAny'>;
  },
  caller: Pick<ToolCaller, 'agentId'>,
): Promise<TrainedAgent | ToolRefusal> {
  const row = await deps.trainingRows.find(caller.agentId);
  if (row === undefined) {
    throw new Error(`Trainer ${caller.agentId} has no training row`);
  }

  const { agentId } = row;
  if (agentId === null) return refused('The agent is not created yet.');

  const agent = await deps.agentRows.findAny(agentId);
  if (agent === undefined) {
    throw new Error(`Training ${row.id} has no agent ${agentId}`);
  }
  if (agent.deletedAt !== null) return refused('The agent was deleted.');

  return {
    training: { ...row, agentId },
    agent,
    content: DeepAgentContentSchema.parse(agent.content),
  };
}

/** The trainings of the agent `ownerId` started, and the checks of them all, oldest first. */
export async function trainingHistory(
  deps: {
    readonly trainingRows: Pick<TrainingsRepository, 'ofAgent'>;
    readonly checkRows: Pick<TrainingChecksRepository, 'ofTrainings'>;
  },
  agentId: string,
  ownerId: string,
): Promise<{
  readonly trainings: readonly TrainingRow[];
  readonly checks: readonly StartedCheckRow[];
}> {
  const trainings = await deps.trainingRows.ofAgent(agentId, ownerId);

  const checks = await deps.checkRows.ofTrainings(
    trainings.map(({ id }) => id),
  );

  return { trainings, checks };
}

/** The criteria each past task was last checked by, by the id of its conversation. */
export function earlierCriteria(
  checks: readonly StartedCheckRow[],
): Map<string, string[]> {
  return new Map(
    checks.flatMap(({ check }) =>
      check.tasks.flatMap(({ pastConversationId, criteria }) =>
        pastConversationId === null
          ? []
          : [[pastConversationId, criteria] as const],
      ),
    ),
  );
}

/**
 * The user's messages in the parent chat after this run's report (re-asks), up to the next run the chat started
 * or the next report. The message the next run started on is that run's task, not a re-ask of this one.
 */
export async function reAsksOf(
  history: Pick<History, 'all'>,
  parentId: string,
  runId: string,
): Promise<string[]> {
  const entries = await history.all(parentId);

  const reportAt = entries.findIndex(
    (entry) => entry.kind === 'child_report' && entry.content.agentId === runId,
  );

  if (reportAt === -1) return [];

  const reAsks: string[] = [];

  for (const entry of entries.slice(reportAt + 1)) {
    if (entry.kind === 'child_report') break;
    if (
      entry.kind === 'tool_result' &&
      entry.content.outcome === 'success' &&
      START_TOOLS.includes(entry.content.tool)
    ) {
      return reAsks.slice(0, -1);
    }
    if (entry.kind === 'user_message') reAsks.push(entry.content.text);
  }

  return reAsks;
}
