import type { ThreadFile } from '@overture-os/contracts';
import type { SessionTask } from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

import { fileLine } from '../../files/agent-files';
import { envelope, MODEL_AUTHOR } from '../../model/provider-messages';
import type { NewHistoryEntry } from '../../session/history';
import type { StateSection } from '../../session/history-entries';
import {
  type AgentSnapshot,
  agentsSnapshot,
} from '../../tools/agents/agent-control-tools';
import { taskLine } from '../../tools/task-list/task-list-rules';
import type { BaseAgent } from '../base-agent';
import { agentOwner } from '../agent-state';

/** The lists of the agent's state, read once in a step before it chooses its work (context-compaction KD-6). */
export interface CurrentState {
  /** The session's task list. */
  readonly tasks: readonly SessionTask[];
  /** The agent's files in the conversation. */
  readonly files: readonly ThreadFile[];
  /** The agent's descendants, the snapshot of `list_agents`. */
  readonly agents: readonly AgentSnapshot[];
}

/**
 * A list of the state as its section: the platform's heading, then the lines in the data envelope — their titles,
 * names and descriptions were written by models and people. An empty list has no section.
 */
function listSection(
  key: string,
  source: string,
  heading: string,
  lines: readonly string[],
): StateSection[] {
  return lines.length === 0
    ? []
    : [
        {
          key,
          text: `${heading}\n${envelope(source, MODEL_AUTHOR, lines.join('\n'))}`,
        },
      ];
}

/** The sections of the task list, the files and the descendants with their status; none for an empty list. */
export function listSections(state: CurrentState): StateSection[] {
  return [
    ...listSection(
      'tasks',
      'your task list',
      'Your task list (task_list), by number:',
      state.tasks.map(taskLine),
    ),
    ...listSection(
      'files',
      'your files',
      'Your files (read a text file with read_file):',
      state.files.map(fileLine),
    ),
    ...listSection(
      'agents',
      'your agents',
      'The agents you started and the agents they started (list_agents):',
      state.agents.map(
        (agent) =>
          `- ${agent.agentId} "${agent.name}", ${agent.model}, ${agent.status}: ${agent.description}`,
      ),
    ),
  ];
}

/**
 * The lists of the agent's state, read now from their sources: the session's task list, the agent's files with those
 * of the messages this step delivers, and the snapshot of `list_agents` (context-compaction KD-6).
 */
export async function readLists(
  agent: Pick<BaseAgent, 'promptBlocks' | 'files' | 'tasks' | 'sessions'>,
  ctx: StepContext,
  /** The entries this step delivers, not written yet. */
  delivered: readonly NewHistoryEntry[],
): Promise<CurrentState> {
  const ownerId = agentOwner(ctx);
  const [tasks, files, agents] = await Promise.all([
    agent.promptBlocks.taskList(ctx.taskId),
    agent.files.listOfAgent(ctx.taskId, ctx.rootId, ownerId, delivered),
    agentsSnapshot(agent, {
      rootId: ctx.rootId,
      ownerId,
      agentId: ctx.taskId,
    }),
  ]);
  return { tasks, files, agents };
}
