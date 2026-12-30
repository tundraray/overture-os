import { activityPath, type ThreadFile } from '@overture-os/contracts';
import type { ActivityRow, SessionTask } from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

import { fileLine } from '../../files/agent-files';
import { envelope, MODEL_AUTHOR } from '../../model/provider-messages';
import type { NewHistoryEntry } from '../../session/history';
import type { StateSection } from '../../session/history-entries';
import {
  type AgentSnapshot,
  startedWork,
} from '../../tools/agents/agent-control-tools';
import type { RunningScript } from '../../session/task-tree';
import { taskLine } from '../../tools/task-list/task-list-rules';
import type { BaseAgent } from '../base-agent';
import { agentOwner } from '../agent-state';

/** The assistant's activities its model is told of, each with its address. */
export interface ToldActivities {
  readonly rootId: string;
  /** The last started first. */
  readonly open: readonly ActivityRow[];
  /** The last changed first. */
  readonly closed: readonly ActivityRow[];
}

/** The lists of the agent's state, read once in a step before it chooses its work (context-compaction KD-6). */
export interface CurrentState {
  /** The session's task list. */
  readonly tasks: readonly SessionTask[];
  /** `null` — the agent leads no activities. */
  readonly activities: ToldActivities | null;
  /** The agent's files in the conversation. */
  readonly files: readonly ThreadFile[];
  /** The agent's descendants, the snapshot of `list_agents`. */
  readonly agents: readonly AgentSnapshot[];
  /** The agent's own scripts that run in the background. */
  readonly scripts: readonly RunningScript[];
}

/**
 * A list of the state as its section: the platform's heading, then the lines in the data envelope — their titles,
 * names and descriptions were written by models and people. An empty list has no section.
 */
export function listSection({
  key,
  source,
  author,
  heading,
  lines,
}: {
  readonly key: string;
  /** What the lines are and who wrote them, as the envelope names it. */
  readonly source: string;
  readonly author: string;
  readonly heading: string;
  readonly lines: readonly string[];
}): StateSection[] {
  return lines.length === 0
    ? []
    : [
        {
          key,
          text: `${heading}\n${envelope(source, author, lines.join('\n'))}`,
        },
      ];
}

/** An open activity comes with its goal; a closed one is only named. */
function activityLines({ rootId, open, closed }: ToldActivities): string[] {
  const line = ({ id, status, title }: ActivityRow, goal: string) =>
    `- ${activityPath(rootId, id)} ${status} "${title}"${goal}`.replaceAll(
      /\s+/g,
      ' ',
    );
  return [
    ...open.map((activity) => line(activity, `: ${activity.goal}`)),
    ...(closed.length === 0 ? [] : ['Closed last:']),
    ...closed.map((activity) => line(activity, '')),
  ];
}

/** The sections of the task list, the activities, the files, the descendants and the running scripts; none for an empty list. */
export function listSections(state: CurrentState): StateSection[] {
  return [
    ...listSection({
      key: 'tasks',
      source: 'your task list',
      author: MODEL_AUTHOR,
      heading: 'Your task list (task_list), by number:',
      lines: state.tasks.map(taskLine),
    }),
    ...listSection({
      key: 'activities',
      source: 'your activities',
      author: MODEL_AUTHOR,
      heading:
        'Your activities (manage_activity). Continue one of these before you start another:',
      lines: state.activities === null ? [] : activityLines(state.activities),
    }),
    ...listSection({
      key: 'files',
      source: 'your files',
      author: MODEL_AUTHOR,
      heading: 'Your files (read a text file with read_file):',
      lines: state.files.map(fileLine),
    }),
    ...listSection({
      key: 'agents',
      source: 'your agents',
      author: MODEL_AUTHOR,
      heading:
        'The agents you started and the agents they started (list_agents):',
      lines: state.agents.map(
        (agent) =>
          `- ${agent.agentId} "${agent.name}", ${agent.model}, ${agent.status}: ${agent.description}`,
      ),
    }),
    ...listSection({
      key: 'scripts',
      source: 'your scripts',
      author: MODEL_AUTHOR,
      heading:
        'Your scripts that run in the background; their outcomes will come as messages:',
      lines: state.scripts.map(
        (script) => `- ${script.scriptId} ${JSON.stringify(script.title)}`,
      ),
    }),
  ];
}

/**
 * The lists of the agent's state, read now from their sources: the session's task list, its activities, its files with those
 * of the messages this step delivers, the descendants and the running scripts.
 */
export async function readLists(
  agent: Pick<
    BaseAgent,
    'promptBlocks' | 'activities' | 'files' | 'tasks' | 'sessions'
  >,
  ctx: StepContext,
  /** The entries this step delivers, not written yet. */
  delivered: readonly NewHistoryEntry[],
): Promise<CurrentState> {
  const ownerId = agentOwner(ctx);
  const [tasks, activities, files, { agents, scripts }] = await Promise.all([
    agent.promptBlocks.taskList(ctx.taskId),
    agent.activities(ctx),
    agent.files.listOfAgent(ctx.taskId, ctx.rootId, ownerId, delivered),
    startedWork(agent, {
      rootId: ctx.rootId,
      ownerId,
      agentId: ctx.taskId,
    }),
  ]);
  return { tasks, activities, files, agents, scripts };
}
