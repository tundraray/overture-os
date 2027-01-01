import type { Logger } from '@overture-os/common';
import { MEMORY_TOOLS, TRAINER_TASK_TYPE } from '@overture-os/contracts';
import type { StepContext, Task, TaskControl } from '@overture-os/runtime';

import { agentOwner, agentTaskInputOf, descendantsOf } from '../../../session';

/** The end of a call that was not done: what it would have answered is recorded. */
interface RecordedCall {
  readonly kind: 'done';
  readonly outcome: 'recorded';
  readonly text: string;
}

/** What the record of a changing MCP call is made from. */
interface ChangingCall {
  readonly callId: string;
  readonly tool: {
    readonly name: string;
    readonly mcp: {
      readonly server: string;
      readonly tool: string;
      readonly readOnly: boolean;
    };
  };
  readonly caller: {
    readonly agentId: string;
    readonly rootId: string;
    readonly ownerId: string;
    readonly trainingId: string | null;
  };
}

/**
 * The training a task belongs to: the nearest `trainer` task on the way from the task itself up to its root; `null` —
 * none. A training's trainer is a root, a test run's is the sub-agent of a chat, so the chat and its other sub-agents
 * belong to none. A task's parent and type never change, so the answer is the same on creation, after a restart and on
 * a revival.
 */
export async function trainingIdOf(
  tasks: Pick<TaskControl, 'get'>,
  task: Pick<StepContext, 'taskId' | 'parentId' | 'ownerId' | 'type'>,
): Promise<string | null> {
  if (task.type === TRAINER_TASK_TYPE) return task.taskId;
  if (task.parentId === null) return null;

  return trainingIdOf(tasks, await tasks.get(task.parentId, agentOwner(task)));
}

/**
 * Place 5 of the training mark: a message, a retry or an interrupt reaches only a trainer that is a conversation's
 * root; whether its conversation takes one is `apps/api`'s rule, checked before. Any other task of a training — a
 * replay, the trainer of a test run — answers as a missing agent.
 */
export async function trainingMember(
  tasks: Pick<TaskControl, 'get'>,
  task: Task,
): Promise<boolean> {
  return task.parentId !== null && (await trainingIdOf(tasks, task)) !== null;
}

/**
 * The run and every agent below it, from the tree in creation order: whose calls count as the run's — a run's profile,
 * or a training's spend under its cap when the run is its trainer.
 */
export function runTasks(tree: readonly Task[], runId: string): string[] {
  return [runId, ...descendantsOf(tree, runId).map((task) => task.taskId)];
}

/**
 * Whether the reports of `task`'s children enter its conversation. The runs of a training's round report to the
 * round's code, which reads them from their rows; a test run, as any other agent, takes the reports.
 */
export function takesChildReports(task: Pick<Task, 'type' | 'input'>): boolean {
  return (
    task.type !== TRAINER_TASK_TYPE ||
    agentTaskInputOf(task.input).testRun === true
  );
}

/** The memory of a training tree's run: it has no user and changes nothing, so it reads the agent's memory only. */
export function trainingMemory(agentId: string): {
  readonly agentId: string;
  readonly userId: null;
  readonly writes: false;
  readonly agentScope: true;
} {
  return { agentId, userId: null, writes: false, agentScope: true };
}

const [REMEMBER_TOOL, , FORGET_TOOL] = MEMORY_TOOLS;

/** The word a memory change answers with; `null` — the tool changes nothing. */
function recordedVerb(tool: string): 'Saved' | 'Deleted' | null {
  if (tool === REMEMBER_TOOL) return 'Saved';

  return tool === FORGET_TOOL ? 'Deleted' : null;
}

/**
 * A memory change of a run whose memory does not write — a training tree's (`trainingMemory`) or another's personal
 * record (`memoryTarget`): not written or checked, it ends `recorded` with the text a real change answers; `null` — the
 * call runs (a read, or a memory that writes).
 */
export function recordedMemoryCall(
  tool: string,
  memory: { readonly writes: boolean },
  description: string,
): RecordedCall | null {
  if (memory.writes) return null;

  const verb = recordedVerb(tool);

  if (verb === null) return null;

  return { kind: 'done', outcome: 'recorded', text: `${verb}: ${description}` };
}

/**
 * Place 2 of the training mark: a changing MCP call of a training is not sent and ends `recorded`; `null` — the call
 * goes out.
 */
export function recordedMcpCall(
  call: ChangingCall,
  logger: Logger,
): RecordedCall | null {
  const { server, tool, readOnly } = call.tool.mcp;
  if (call.caller.trainingId === null || readOnly) return null;

  logger.info('mcp call recorded', {
    taskId: call.caller.agentId,
    rootId: call.caller.rootId,
    trainingId: call.caller.trainingId,
    ownerId: call.caller.ownerId,
    callId: call.callId,
    tool,
    server,
  });

  return {
    kind: 'done',
    outcome: 'recorded',
    text: `Action recorded, not executed: ${call.tool.name}`,
  };
}
