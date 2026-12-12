import { FormAnswersSchema } from '@overture-os/contracts';
import { QUESTION_TASK_TYPE, type Task } from '@overture-os/runtime';
import { z } from 'zod';

/** A question to a human (data-model/design-runtime.md, KD-3): a task of the tree that is not an agent. */
export function isQuestion(task: Pick<Task, 'type'>): boolean {
  return task.type === QUESTION_TASK_TYPE;
}

/**
 * The agent tasks of a tree: every reader of a tree that shows or counts agents skips the questions
 * (data-model/design-runtime.md).
 */
export function agentTasksOf(tree: readonly Task[]): Task[] {
  return tree.filter((task) => !isQuestion(task));
}

/** A question of `agentId` waits for the user (data-model/design-runtime.md). */
export function hasOpenQuestion(
  tree: readonly Task[],
  agentId: string,
): boolean {
  return tree.some(
    (task) =>
      task.parentId === agentId &&
      isQuestion(task) &&
      task.status === 'waiting',
  );
}

/**
 * The agent descendants of `agentId` in a tree listed in creation order: a parent is always created
 * before its child, so one pass collects the whole subtree. A question is a leaf, so skipping it
 * loses no agent.
 */
export function descendantsOf(tree: readonly Task[], agentId: string): Task[] {
  const subtree = new Set([agentId]);
  const descendants: Task[] = [];
  for (const task of agentTasksOf(tree)) {
    if (task.parentId !== null && subtree.has(task.parentId)) {
      subtree.add(task.taskId);
      descendants.push(task);
    }
  }
  return descendants;
}

/** The agent `targetId` when it is a descendant of `callerId`, else undefined. */
export function descendantOf(
  tree: readonly Task[],
  callerId: string,
  targetId: string,
): Task | undefined {
  return descendantsOf(tree, callerId).find((task) => task.taskId === targetId);
}

/**
 * The answer `resolveConfirmation` gives the question; `args` — the user's edit, if the tool allows one;
 * `allowInConversation` — the third answer «allow in this conversation» (improvements design-server.md Flow 2).
 */
export const ConfirmationResolutionSchema = z.object({
  approve: z.boolean(),
  args: z.unknown().optional(),
  allowInConversation: z.boolean().optional(),
  /** The user's answers to an `agents.question` card; absent — he skipped it (agent-guidance KD-1). */
  answers: FormAnswersSchema.optional(),
  /** What the user said with a refusal: the text of the rejected call's result. */
  comment: z.string().optional(),
});
