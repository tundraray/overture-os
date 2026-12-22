import type { Logger } from '@overture-os/common';
import {
  MEMORY_TOOLS,
  isTrainingBuiltin,
  TRAINER_TASK_TYPE,
} from '@overture-os/contracts';
import { type RecordHeader } from '../start/record-library';
import type { StepContext, Task, TaskControl } from '@overture-os/runtime';

import { agentOwner } from '../agent/agent-state';
import type { NewHistoryEntry } from '../session/history';
import { agentTaskInputOf } from '../session/sessions';
import { descendantsOf } from '../session/task-tree';
import type { McpCall } from '../tools/call-check';
import type { MemoryTarget, ToolRunResult } from '../tools/tool';
import type { ToolExecution } from '../tools/tool-execution';

/**
 * The training a task belongs to (self-learning design-training.md KD-3): the nearest `trainer` task on the way from
 * the task itself up to its root; `null` — none. A training's trainer is a root, a test run's is the sub-agent of a
 * chat, so the chat and its other sub-agents belong to none. A task's parent and type never change, so the answer is
 * the same on creation, after a restart and on a revival.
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
 * Place 5 of the training mark (self-learning design-training.md KD-3; trainer-continue design-server.md, KD-1): a
 * message, a retry or an interrupt reaches only a trainer that is a conversation's root; whether its conversation
 * takes one is `apps/api`'s rule, checked before. Any other task of a training — a replay, the trainer of a test run —
 * answers as a missing agent.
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
 * The delivered entries that `task`'s conversation takes. The runs of a training's round report to the round's code,
 * which reads them from their rows, so their reports and documents never enter the training's conversation; the
 * conversation of a test run, as of any other agent, takes every entry.
 */
export function withoutRunReports(
  task: Pick<Task, 'type' | 'input'>,
  entries: readonly NewHistoryEntry[],
): readonly NewHistoryEntry[] {
  const isTraining =
    task.type === TRAINER_TASK_TYPE &&
    agentTaskInputOf(task.input).testRun !== true;
  return isTraining
    ? entries.filter((entry) => entry.kind !== 'child_report')
    : entries;
}

/** The trainer's and the judge's records: never listed, never a chip's choice (KD-4; judge-agent KD-1). */
export function isTrainerRecord(
  header: Pick<RecordHeader, 'builtinKey'>,
): boolean {
  return isTrainingBuiltin(header.builtinKey);
}

/**
 * The memory of a training tree's run (design-training.md KD-3, place 4): it has no user and changes nothing,
 * so it reads the agent's memory only.
 */
export function trainingMemory(agentId: string): MemoryTarget {
  return { agentId, userId: null, writes: false, agentScope: true };
}

const [REMEMBER_TOOL, , FORGET_TOOL] = MEMORY_TOOLS;

/**
 * A memory change of a run whose memory does not write — a training tree's (`trainingMemory`, place 4) or another's
 * personal record (`memoryTarget`): not written or checked, it ends `recorded` with the text a real change answers;
 * `null` — the call runs (a read, or a memory that writes).
 */
export function recordedMemoryCall(
  tool: string,
  memory: MemoryTarget,
  description: string,
): ToolRunResult | null {
  if (memory.writes) return null;
  const verb =
    tool === REMEMBER_TOOL ? 'Saved' : tool === FORGET_TOOL ? 'Deleted' : null;
  if (verb === null) return null;
  return { kind: 'done', outcome: 'recorded', text: `${verb}: ${description}` };
}

/**
 * Place 2 of the training mark (design-training.md KD-3): a changing MCP call of a training is not sent and
 * ends `recorded`; `null` — the call goes out.
 */
export function recordedMcpCall(
  call: McpCall,
  logger: Logger,
): ToolExecution | null {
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
