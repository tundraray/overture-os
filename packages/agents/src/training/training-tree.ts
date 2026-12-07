import type { Logger } from '@overture-os/common';
import {
  MEMORY_TOOLS,
  isTrainingBuiltin,
  TRAINER_TASK_TYPE,
} from '@overture-os/contracts';
import { type RecordHeader } from '../start/record-library';
import type { StepContext, Task, TaskControl } from '@overture-os/runtime';

import { agentOwner } from '../agent/agent-state';
import type { McpCall } from '../tools/call-check';
import type { MemoryTarget, ToolRunResult } from '../tools/tool';
import type { ToolExecution } from '../tools/tool-execution';

/**
 * Whether the task is in a training tree — its root is a `trainer` task (self-learning design-training.md KD-3):
 * a root by its own type, any other task by one read of its root's type. The root never changes, so the answer
 * is the same on creation and after a restart.
 */
export async function inTrainingTree(
  tasks: Pick<TaskControl, 'get'>,
  task: Pick<StepContext, 'taskId' | 'rootId' | 'ownerId' | 'type'>,
): Promise<boolean> {
  const rootType =
    task.taskId === task.rootId
      ? task.type
      : (await tasks.get(task.rootId, agentOwner(task))).type;
  return rootType === TRAINER_TASK_TYPE;
}

/**
 * Place 5 of the training-tree mark (self-learning design-training.md KD-3; trainer-continue design-server.md, KD-1): a
 * message or a retry reaches only a training tree's root — the trainer; whether its conversation takes one is
 * `apps/api`'s rule, checked before. Any other task of the tree answers as a missing agent.
 */
export async function trainingTreeMember(
  tasks: Pick<TaskControl, 'get'>,
  task: Task,
): Promise<boolean> {
  return task.taskId !== task.rootId && inTrainingTree(tasks, task);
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
 * Place 2 of the training-tree mark (design-training.md KD-3): a changing MCP call of a training tree is not sent and
 * ends `recorded`; `null` — the call goes out.
 */
export function recordedMcpCall(
  call: McpCall,
  logger: Logger,
): ToolExecution | null {
  const { server, tool, readOnly } = call.tool.mcp;
  if (!call.caller.training || readOnly) return null;
  logger.info('mcp call recorded', {
    taskId: call.caller.agentId,
    rootId: call.caller.rootId,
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
