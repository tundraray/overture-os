import {
  AgentFailureReasonSchema,
  TaskStatusSchema,
  WaitReasonSchema,
} from '@overture-os/contracts';
import type { Task } from '@overture-os/runtime';
import { hasOpenQuestion } from '../session/task-tree';

/** Failures a retry of the same turn would hit again: the quota, the disabled account (turn-context KD-5, AC-04.6) and the model's refusal, whose messages are not sent again. */
const UNRETRYABLE_REASONS: readonly string[] = [
  AgentFailureReasonSchema.enum.quota_exhausted,
  AgentFailureReasonSchema.enum.owner_disabled,
  AgentFailureReasonSchema.enum.model_refused,
];

/**
 * Whether a conversation's failed turn may be retried (turn-context KD-5): its root is `failed`, and not for a
 * reason a retry would meet again. One rule for the retry route and the view's `retryable`.
 */
export function isRetryable(root: {
  readonly status: string;
  readonly failureReason: string | null;
}): boolean {
  return (
    root.status === 'failed' &&
    (root.failureReason === null ||
      !UNRETRYABLE_REASONS.includes(root.failureReason))
  );
}

/** What an interrupt does to an agent. */
export type InterruptAction = 'nothing' | 'stop' | 'interrupt';

/**
 * Picks what an interrupt does to an agent: nothing while it waits for messages, a stop of it and its tree while it waits
 * for the user's answer to one of its requests, and the interrupt message otherwise.
 */
export function interruptActionOf(
  agent: Pick<Task, 'taskId' | 'status' | 'waitReason'>,
  tree: readonly Task[],
): InterruptAction {
  if (agent.status !== TaskStatusSchema.enum.waiting) return 'interrupt';
  if (agent.waitReason === WaitReasonSchema.enum.messages) return 'nothing';
  return agent.waitReason === WaitReasonSchema.enum.children &&
    hasOpenQuestion(tree, agent.taskId)
    ? 'stop'
    : 'interrupt';
}
