import { AgentFailureReasonSchema } from '@overture-os/contracts';

/** Failures a retry of the same turn would hit again: the quota and the disabled account (turn-context KD-5, AC-04.6). */
const UNRETRYABLE_REASONS: readonly string[] = [
  AgentFailureReasonSchema.enum.quota_exhausted,
  AgentFailureReasonSchema.enum.owner_disabled,
];

/**
 * Whether a conversation's failed turn may be retried (turn-context KD-5): its root is `failed`, and not by the quota or a
 * disabled account. One rule for the retry route and the view's `retryable`.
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
