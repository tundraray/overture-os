import { ASSESSED_TASKS_MIN, type RoundEnd } from '@overture-os/contracts';

/** Whether the tasks of a round not left out of it are enough for a check of quality. */
export function enoughTasks(usableTasks: number): boolean {
  return usableTasks >= ASSESSED_TASKS_MIN;
}

/**
 * Whether the round opens its next attempt or ends: it ends when fewer tasks are left than a check needs, at the limit of attempts, or when the window's rest is
 * less than the last attempt's spend — before the first attempt, than the spend of the base replays.
 */
export function nextAttempt(facts: {
  /** Tasks of the round not left out of it. */
  readonly usableTasks: number;
  /** Attempts of this round so far. */
  readonly attempts: number;
  readonly attemptLimit: number;
  readonly remainingUsd: number;
  /** `null` before the first attempt. */
  readonly lastAttemptUsd: number | null;
  readonly baseReplaysUsd: number;
}):
  | { readonly kind: 'attempt' }
  | {
      readonly kind: 'end';
      readonly reason: Extract<
        RoundEnd,
        'attempt_limit' | 'budget' | 'low_coverage'
      >;
    } {
  if (!enoughTasks(facts.usableTasks)) {
    return { kind: 'end', reason: 'low_coverage' };
  }
  if (facts.attempts >= facts.attemptLimit) {
    return { kind: 'end', reason: 'attempt_limit' };
  }

  const needed = facts.lastAttemptUsd ?? facts.baseReplaysUsd;
  return facts.remainingUsd < needed
    ? { kind: 'end', reason: 'budget' }
    : { kind: 'attempt' };
}

/** A past task a round may replay, newest first in its list. */
export interface PastCandidate {
  readonly id: string;
  readonly failed: boolean;
  readonly reAsks: number;
  readonly costUsd: number;
}

/**
 * The past tasks of a round from the candidates, newest first, on `slots` places: the newest failed one, the newest
 * one the user asked again after and the most expensive one — a task of two groups takes one place — then the newest
 * of the rest. The chosen keep the candidates' order.
 */
export function pickPastTasks(
  candidates: readonly PastCandidate[],
  slots: number,
): string[] {
  const dearest = candidates.reduce<PastCandidate | undefined>(
    (best, candidate) =>
      best === undefined || candidate.costUsd > best.costUsd ? candidate : best,
    undefined,
  );

  const groups = [
    candidates.find((candidate) => candidate.failed),
    candidates.find((candidate) => candidate.reAsks > 0),
    dearest,
  ].filter((candidate) => candidate !== undefined);

  const picked = new Set(
    [...new Set(groups.map((candidate) => candidate.id))].slice(0, slots),
  );

  for (const candidate of candidates) {
    if (picked.size >= slots) break;

    picked.add(candidate.id);
  }

  return candidates
    .filter((candidate) => picked.has(candidate.id))
    .map((candidate) => candidate.id);
}
