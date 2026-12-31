import { z } from 'zod';

import { CODE_RUN_TASK_TYPE, FormAnswersSchema } from '@overture-os/contracts';
import {
  isFinished,
  QUESTION_TASK_TYPE,
  type Task,
} from '@overture-os/runtime';

/**
 * What an agent or a background script carries of the tracker tasks it was started for; both absent for the user's own
 * turn.
 */
export const TrackerWorkSchema = z.object({
  /** The tasks whose run the turn that started it was: the work here and the turn its report opens are theirs too. */
  grantingTaskIds: z.array(z.string().min(1)).optional(),
  /** Every task it works for: a run of one ends only when it has ended. */
  trackerTaskIds: z.array(z.string().min(1)).optional(),
});
export type TrackerWork = z.infer<typeof TrackerWorkSchema>;

/** A question to a human: a task of the tree that is not an agent. */
export function isQuestion(task: Pick<Task, 'type'>): boolean {
  return task.type === QUESTION_TASK_TYPE;
}

/** The input of a background script's task: the call it came from and what names it. */
export const ScriptTaskInputSchema = z.object({
  /** The call that started the script; with the parent agent it names the run. */
  callId: z.string().min(1),
  /** The run's description, or the saved script's name. */
  title: z.string(),
  /** The saved script's name; `null` for `run_code`. */
  script: z.string().nullable(),
  startedAt: z.iso.datetime(),
  ...TrackerWorkSchema.shape,
});
export type ScriptTaskInput = z.infer<typeof ScriptTaskInputSchema>;

/** A script that went to the background: a task of the tree that is not an agent. */
export function isScript(task: Pick<Task, 'type'>): boolean {
  return task.type === CODE_RUN_TASK_TYPE;
}

/**
 * The agent tasks of a tree: every reader of a tree that shows or counts agents skips the questions and the
 * background scripts.
 */
export function agentTasksOf(tree: readonly Task[]): Task[] {
  return tree.filter((task) => !isQuestion(task) && !isScript(task));
}

/** The background scripts `agentId` itself started, in creation order. */
export function scriptTasksOf(tree: readonly Task[], agentId: string): Task[] {
  return tree.filter((task) => isScript(task) && task.parentId === agentId);
}

/** A running background script as its agent sees it. */
export interface RunningScript {
  readonly scriptId: string;
  readonly title: string;
}

/** The scripts of `agentId` that have not ended yet. */
export function runningScriptsOf(
  tree: readonly Task[],
  agentId: string,
): RunningScript[] {
  return scriptTasksOf(tree, agentId)
    .filter((task) => !isFinished(task.status))
    .map((task) => ({
      scriptId: task.taskId,
      title: ScriptTaskInputSchema.parse(task.input).title,
    }));
}

/** A question of `agentId` waits for the user. */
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
 * before its child, so one pass collects the whole subtree. A question and a script are leaves, so
 * skipping them loses no agent.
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
 * `allowInConversation` — the third answer «allow in this conversation».
 */
export const ConfirmationResolutionSchema = z.object({
  approve: z.boolean(),
  args: z.unknown().optional(),
  allowInConversation: z.boolean().optional(),
  /** The user's answers to an `agents.question` card; absent — he skipped it. */
  answers: FormAnswersSchema.optional(),
  /** What the user said with a refusal: the text of the rejected call's result. */
  comment: z.string().optional(),
  /** The answer «allow until the reply ends» to a CLI's request. */
  forSession: z.literal(true).optional(),
});
