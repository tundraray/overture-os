import {
  AgentMessageKindSchema,
  type AgentStatus,
  TRAINER_TASK_TYPE,
} from '@overture-os/contracts';
import type { TaskControl } from '@overture-os/runtime';
import { z } from 'zod';

import { type CliAccess, CLI_REFUSAL_TEXT } from '../../cli/cli-access';
import { agentStatus } from '../../session/agent-view';
import { messagePayload } from '../../session/resume';
import type { Sessions } from '../../session/sessions';
import {
  descendantOf,
  descendantsOf,
  hasOpenQuestion,
  type RunningScript,
  runningScriptsOf,
  scriptTasksOf,
} from '../../session/task-tree';
import {
  admitTrainerRevival,
  type RevivalTerms,
  revivalTerms,
  type TrainerRevivalDeps,
} from '../../training/trainer-revival';
import { trainingIdOf } from '../../training/training-tree';
import type { InCommitAgentTool, OutsideAgentTool, ToolCaller } from '../tool';

/** The task operations the built-in tools use. */
export type BuiltinTasks = Pick<TaskControl, 'get' | 'listTree' | 'stop'>;

const ListAgentsArgsSchema = z.object({});
type ListAgentsArgs = z.infer<typeof ListAgentsArgsSchema>;

export interface ListAgentsDeps {
  readonly tasks: Pick<TaskControl, 'listTree'>;
  readonly sessions: Pick<Sessions, 'getMany'>;
}

/** A descendant of an agent as `list_agents` and the agent's state show it (context-compaction KD-6). */
export interface AgentSnapshot {
  readonly agentId: string;
  readonly description: string;
  readonly name: string;
  readonly model: string;
  readonly status: AgentStatus;
}

/** What an agent has started: its descendants, and its own scripts that still run in the background. */
export interface StartedWork {
  readonly agents: readonly AgentSnapshot[];
  readonly scripts: readonly RunningScript[];
}

/**
 * The agent's descendants — the agents it started and the agents they started — with their status, and its own running
 * scripts, read now; the one snapshot of `list_agents` and of the agent's state every step reads.
 */
export async function startedWork(
  deps: ListAgentsDeps,
  caller: Pick<ToolCaller, 'rootId' | 'ownerId' | 'agentId'>,
): Promise<StartedWork> {
  const tree = await deps.tasks.listTree(caller.rootId, caller.ownerId);
  const descendants = descendantsOf(tree, caller.agentId);
  const sessionsById = await deps.sessions.getMany(
    descendants.map((task) => task.taskId),
  );
  const agents = descendants.flatMap((task) => {
    const session = sessionsById.get(task.taskId);
    if (session === undefined) return [];
    return [
      {
        agentId: task.taskId,
        description: session.description,
        name: session.name,
        model: session.model,
        status: agentStatus({
          taskStatus: task.status,
          waitReason: task.waitReason,
          pendingInterrupt: false,
          sessionInterrupted: session.interrupted,
          openQuestion: hasOpenQuestion(tree, task.taskId),
        }),
      },
    ];
  });
  return { agents, scripts: runningScriptsOf(tree, caller.agentId) };
}

/**
 * `list_agents` (design-agents.md): the caller's descendants — id, description, name, model, status — and after them
 * its running scripts — id, title.
 */
export function createListAgentsTool(
  deps: ListAgentsDeps,
): OutsideAgentTool<ListAgentsArgs> {
  return {
    name: 'list_agents',
    readOnly: true,
    description:
      'A snapshot of the agents you started and the agents they started: id, description, name, model and status; ' +
      'and of your scripts that still run in the background: id and title. ' +
      'Use it to answer a question about them, never to wait for them: their reports and outcomes arrive on their own as messages.',
    argsSchema: ListAgentsArgsSchema,
    mode: 'outside',
    async execute({ caller }) {
      const { agents, scripts } = await startedWork(deps, caller);
      const started = [...agents, ...scripts];
      return started.length === 0
        ? {
            kind: 'done',
            outcome: 'empty',
            text: 'You have started no agents, and no script of yours runs in the background.',
          }
        : { kind: 'done', outcome: 'success', text: JSON.stringify(started) };
    },
  };
}

const MessageAgentArgsSchema = z.object({
  agentId: z
    .string()
    .min(1)
    .describe('Id of an agent you started, or of one it started'),
  message: z.string().min(1).describe('The text of the message'),
});
type MessageAgentArgs = z.infer<typeof MessageAgentArgsSchema>;

/**
 * `message_agent` in the commit transaction (design-agents.md): the target is only a
 * descendant of the caller (`unknown_agent` otherwise); the message goes with `revive`, so a finished
 * descendant continues. A message to a stopped agent carries the `resume` mark (plan Notes 5). The agents of a
 * training are `unknown_agent` outside it: a message would revive a finished one. The one exception is the trainer of
 * a test run its chat started: the chat passes it the user's requests. A finished one is revived for the next round
 * only when `admitTrainerRevival` lets it; one still at work takes the message as any agent. An agent in a CLI takes it
 * when it would take the user's own message from the computer of the call.
 */
export function createMessageAgentTool(deps: {
  readonly tasks: Pick<TaskControl, 'get' | 'listTree'>;
  readonly revival: TrainerRevivalDeps;
  readonly cliAccess: CliAccess;
}): InCommitAgentTool<MessageAgentArgs, RevivalTerms> {
  return {
    name: 'message_agent',
    description:
      'Send a message to an agent you started (or one it started). A finished agent continues its work with the message.',
    argsSchema: MessageAgentArgsSchema,
    mode: 'in_commit',
    prepare: ({ caller }) => revivalTerms(deps.revival, caller.ownerId),
    async execute({ args, caller, effects, prepared, installationId }) {
      const tree = await deps.tasks.listTree(caller.rootId, caller.ownerId);
      const target = descendantOf(tree, caller.agentId, args.agentId);
      const ownTrainer =
        target?.type === TRAINER_TASK_TYPE &&
        target.parentId === caller.agentId;
      if (
        target === undefined ||
        (!ownTrainer &&
          (await trainingIdOf(deps.tasks, target)) !== caller.trainingId)
      )
        return { kind: 'refused', reason: 'unknown_agent' };
      const closed = await deps.cliAccess.refusal(
        target.taskId,
        installationId ?? null,
      );
      if (closed !== null) {
        const { why, tell } = CLI_REFUSAL_TEXT[closed];
        return {
          kind: 'refused',
          reason: closed,
          text: `The message was not sent to the agent: ${why}. Tell the user ${tell}.`,
        };
      }
      if (ownTrainer && target.finishedAt !== null) {
        if (prepared === undefined)
          throw new Error(
            `message_agent of agent ${caller.agentId} runs without its prepare`,
          );
        const refusal = await admitTrainerRevival(deps.revival, {
          trainer: target,
          finishedAt: target.finishedAt,
          chatId: caller.agentId,
          ownerId: caller.ownerId,
          tree,
          terms: prepared,
        });
        if (refusal !== null)
          return { kind: 'refused', reason: 'not_allowed', text: refusal };
      }
      const targetParent =
        tree.find((task) => task.taskId === target.parentId) ?? null;
      await effects.enqueue({
        recipientId: target.taskId,
        kind: AgentMessageKindSchema.enum.agent_message,
        payload: {
          ...messagePayload(args.message, target, targetParent),
          fromAgentId: caller.agentId,
        },
        revive: true,
      });
      return {
        kind: 'done',
        outcome: 'success',
        text: `Message delivered to agent ${target.taskId}.`,
      };
    },
  };
}

const StopAgentArgsSchema = z.object({
  agentId: z
    .string()
    .min(1)
    .describe(
      'Id of an agent you started, or of one it started, or of your script that runs in the background',
    ),
});
type StopAgentArgs = z.infer<typeof StopAgentArgsSchema>;

/**
 * `stop_agent` (design-agents.md): stops a descendant of the caller and its own
 * descendants, or a background script of the caller itself, through `tasks.stop`; any other target is refused with
 * `unknown_agent`.
 */
export function createStopAgentTool(deps: {
  readonly tasks: BuiltinTasks;
}): OutsideAgentTool<StopAgentArgs> {
  return {
    name: 'stop_agent',
    description:
      'Stop an agent you started (or one it started) together with the agents it started, or a script of yours that runs in the background.',
    argsSchema: StopAgentArgsSchema,
    mode: 'outside',
    async execute({ args, caller }) {
      const tree = await deps.tasks.listTree(caller.rootId, caller.ownerId);
      const script = scriptTasksOf(tree, caller.agentId).some(
        (task) => task.taskId === args.agentId,
      );
      if (
        !script &&
        descendantOf(tree, caller.agentId, args.agentId) === undefined
      )
        return { kind: 'refused', reason: 'unknown_agent' };
      const stopped = await deps.tasks.stop(args.agentId, caller.ownerId);
      return {
        kind: 'done',
        outcome: 'success',
        text:
          stopped.length === 0
            ? `${script ? 'Script' : 'Agent'} ${args.agentId} had already finished.`
            : JSON.stringify({ stopped }),
      };
    },
  };
}
