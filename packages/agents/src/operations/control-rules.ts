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
type InterruptAction = 'nothing' | 'stop' | 'interrupt';

/**
 * Picks what an interrupt does to an agent by its state: a stop of it and its tree while a request to the user holds it,
 * nothing while it waits for messages with no request open, and the interrupt message otherwise. With a request open an
 * agent that waits for messages gets the message too: the runtime drops the request with it.
 */
export function interruptActionOf(
  agent: Pick<Task, 'taskId' | 'status' | 'waitReason'>,
  tree: readonly Task[],
): InterruptAction {
  if (agent.status !== TaskStatusSchema.enum.waiting) return 'interrupt';
  const asks = hasOpenQuestion(tree, agent.taskId);
  if (agent.waitReason === WaitReasonSchema.enum.messages)
    return asks ? 'interrupt' : 'nothing';
  return agent.waitReason === WaitReasonSchema.enum.children && asks
    ? 'stop'
    : 'interrupt';
}
