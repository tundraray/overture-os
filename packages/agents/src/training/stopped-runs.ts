import {
  type Comparison,
  type TaskStatus,
  TaskStatusSchema,
} from '@overture-os/contracts';
import { isFinished } from '@overture-os/runtime';

/** The statuses of a round's runs by their ids; a run missing here is left as it is. */
export type RunStatuses = ReadonlyMap<string, TaskStatus>;

const { stopped } = TaskStatusSchema.enum;

/**
 * The comparison list with every pair cut off by a stop reset to its start (trainer-continue design-server.md,
 * KD-3): a pair without a verdict whose two replays have finished and one of them `stopped` loses both replay ids,
 * so the step starts both again. A decided pair and a pair with a replay still running stay as they are.
 */
export function withStoppedPairsReset(
  comparisons: readonly Comparison[],
  statuses: RunStatuses,
): Comparison[] {
  return comparisons.map((comparison) => {
    const { baseReplayId, proposedReplayId, verdict } = comparison;
    if (verdict !== null || baseReplayId === null || proposedReplayId === null)
      return comparison;
    const ends = [statuses.get(baseReplayId), statuses.get(proposedReplayId)];
    const cutOff =
      ends.every((status) => status !== undefined && isFinished(status)) &&
      ends.includes(stopped);
    return cutOff
      ? { ...comparison, baseReplayId: null, proposedReplayId: null }
      : comparison;
  });
}
