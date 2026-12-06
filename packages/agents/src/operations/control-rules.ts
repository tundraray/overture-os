import {
  AgentFailureReasonSchema,
  type Question,
  type QuestionAnswer,
} from '@overture-os/contracts';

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

/**
 * Why `answers` do not fit the card's questions (DC-1), or `null` when they do: one answer per question in their
 * order, only the labels of that question's options, each once; without `multiSelect` at most one label and
 * never a label together with "Other".
 */
export function answersMismatch(
  questions: readonly Question[],
  answers: readonly QuestionAnswer[],
): string | null {
  if (answers.length !== questions.length)
    return `answers: ${answers.length} answers for ${questions.length} questions`;
  for (const [index, question] of questions.entries()) {
    const { selected, other } = answers[index] ?? { selected: [], other: null };
    const labels = new Set(question.options.map((option) => option.label));
    if (selected.some((label) => !labels.has(label)))
      return `answers.${index}.selected: no such option`;
    if (new Set(selected).size !== selected.length)
      return `answers.${index}.selected: an option is chosen twice`;
    if (!question.multiSelect && selected.length > 1)
      return `answers.${index}.selected: one option at most`;
    if (!question.multiSelect && selected.length > 0 && other !== null)
      return `answers.${index}: an option and an own answer together`;
  }
  return null;
}
