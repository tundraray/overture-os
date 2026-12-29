import {
  type BaseReplay,
  type DeepAgentContent,
  DeepAgentContentSchema,
  parseSettingsValue,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
  TaskStatusSchema,
} from '@overture-os/contracts';
import type {
  AgentTrainingRow,
  AgentsRepository,
  ConversationsRepository,
  RuntimeModelCallsRepository,
  SettingsRepository,
  TrainingsRepository,
} from '@overture-os/db';

import type { AccessGate } from '../access-gate';
import type { History } from '../session/history';
import type { ToolCaller } from '../tools/tool';
import type { ToolRegistry } from '../tools/tool-registry';
import { pickPastTasks } from './round-rules';

/** The administrator's `self_learning_settings`, read where a training or a test run needs them. */
export async function selfLearningSettings(
  settingsRows: Pick<SettingsRepository, 'read'>,
) {
  return parseSettingsValue(
    'self_learning_settings',
    (await settingsRows.read('self_learning_settings')).value,
  );
}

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

/** The newest past tasks a start and a trainer's read look through. */
const PAST_TASKS_SCANNED = 50;

/**
 * The past tasks of the agent outside the projects the owner does not see, newest first, whose runs called no MCP tool
 * he has no right to
 * (design-training.md, KD-2): the tasks of a round and every trainer's read take them by this one rule.
 * A past call names only its server and tool, so the gate is asked of the tool in the server's current list;
 * a tool gone from the list, of a switched-off server, or switched off is not available (access-levels KD-4).
 * `filter` narrows the scan (`ConversationsRepository.pastTasks`): only that conversation when it is one, only the
 * runs of one owner, only the runs that ended in a window (daily-learning KD-6). The trainer gives no owner and no
 * window.
 */
async function pastTaskRows(
  deps: PastTaskDeps,
  ownerId: string,
  agentId: string,
  filter: Omit<PastTasksOptions, 'viewerId' | 'limit'> = {},
) {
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
  return past.filter((row) => !denied.has(row.id));
}

/** The ids of the agent's past tasks the owner may see, newest first (`pastTaskRows`). */
export async function pastTaskIds(
  deps: PastTaskDeps,
  ownerId: string,
  agentId: string,
  filter: Omit<PastTasksOptions, 'viewerId' | 'limit'> = {},
): Promise<string[]> {
  return (await pastTaskRows(deps, ownerId, agentId, filter)).map(
    (row) => row.id,
  );
}

/** The tasks of a new round and how many of them failed and were asked again after. */
export interface RoundTasks {
  readonly baseReplays: BaseReplay[];
  readonly failed: number;
  readonly reAsked: number;
}

/**
 * The tasks of a new round on `slots` places, chosen from the agent's past tasks by status, re-asks and the cost of
 * their runs with their subagents (`pickPastTasks`), each with no replay yet.
 */
export async function roundTasks(
  deps: PastTaskDeps & {
    readonly history: Pick<History, 'after'>;
    readonly modelCallRows: Pick<RuntimeModelCallsRepository, 'sumRuns'>;
  },
  ownerId: string,
  agentId: string,
  slots: number,
): Promise<RoundTasks> {
  const rows = await pastTaskRows(deps, ownerId, agentId);
  const [costs, reAsks] = await Promise.all([
    deps.modelCallRows.sumRuns(rows.map((row) => row.id)),
    Promise.all(
      rows.map(async (row) =>
        row.parentId === null
          ? 0
          : (await reAsksOf(deps.history, row.parentId, row.id)).length,
      ),
    ),
  ]);
  const candidates = rows.map((row, index) => ({
    id: row.id,
    failed: row.status === TaskStatusSchema.enum.failed,
    reAsks: reAsks[index]!,
    costUsd: Number(costs.find((cost) => cost.runId === row.id)?.costUsd ?? 0),
  }));
  const picked = new Set(pickPastTasks(candidates, slots));
  const chosen = candidates.filter((candidate) => picked.has(candidate.id));
  return {
    baseReplays: chosen.map((candidate) => ({
      pastConversationId: candidate.id,
      replayId: null,
      excluded: null,
    })),
    failed: chosen.filter((candidate) => candidate.failed).length,
    reAsked: chosen.filter((candidate) => candidate.reAsks > 0).length,
  };
}

/** A training with its base version. */
export interface TrainingBase {
  readonly training: AgentTrainingRow;
  readonly number: number;
  readonly content: DeepAgentContent;
}

/** The refusal of a read of the base before a test run created its agent. */
export interface NoAgentYet {
  readonly kind: 'refused';
  readonly reason: 'invalid_arguments';
  readonly text: string;
}

/**
 * The trainer's training — the row under its id — with the version the trainer works on: a training's base,
 * a test run's latest (design-trainer-dialog.md, KD-7); never from the model's arguments. A test run before its
 * agent is created gets a refusal for the model.
 */
export async function trainingBase(
  deps: {
    readonly trainingRows: Pick<TrainingsRepository, 'find'>;
    readonly agentRows: Pick<
      AgentsRepository,
      'findVersion' | 'trainingVersions'
    >;
  },
  caller: Pick<ToolCaller, 'agentId'>,
): Promise<TrainingBase | NoAgentYet> {
  const row = await deps.trainingRows.find(caller.agentId);
  if (row === undefined)
    throw new Error(`Trainer ${caller.agentId} has no training row`);
  const { agentId, baseVersionId } = row;
  if (agentId === null || baseVersionId === null)
    return {
      kind: 'refused',
      reason: 'invalid_arguments',
      text: 'The agent is not created yet.',
    };
  const latest =
    row.description === null
      ? undefined
      : (await deps.agentRows.trainingVersions(row.id)).at(-1);
  const version = latest ?? (await deps.agentRows.findVersion(baseVersionId));
  if (version?.kind !== 'deep_agent')
    throw new Error(
      `Training ${row.id} has no deep agent base version ${baseVersionId}`,
    );
  return {
    training: { ...row, agentId, baseVersionId },
    number: version.number,
    content: DeepAgentContentSchema.parse(version.content),
  };
}

const START_TOOLS: readonly string[] = [
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
];

/**
 * The user's messages in the parent chat after this run's report (re-asks), up to the next run the chat started
 * or the next report. The message the next run started on is that run's task, not a re-ask of this one.
 */
export async function reAsksOf(
  history: Pick<History, 'after'>,
  parentId: string,
  runId: string,
): Promise<string[]> {
  const entries = await history.after(parentId, 0);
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
    )
      return reAsks.slice(0, -1);
    if (entry.kind === 'user_message') reAsks.push(entry.content.text);
  }
  return reAsks;
}
