import {
  type Comparison,
  type TaskStatus,
  TaskStatusSchema,
  type TestRunTest,
} from '@overture-os/contracts';
import { isFinished } from '@overture-os/runtime';

/** The statuses of a round's runs by their ids; a run missing here is left as it is. */
export type RunStatuses = ReadonlyMap<string, TaskStatus>;

const { stopped } = TaskStatusSchema.enum;

/**
 * The comparison list with every pair cut off by a stop reset to its start (trainer-continue design-server.md,
 * KD-3): a pair without a verdict whose two replays have finished and one of them `stopped` loses both replay ids,
 * so the step starts both again; a pair whose judge ended `stopped` loses its judge, so the step starts it again
 * (judge-agent KD-4). A decided pair and a pair with a replay still running stay as they are.
 */
export function withStoppedPairsReset(
  comparisons: readonly Comparison[],
  statuses: RunStatuses,
): Comparison[] {
  return comparisons.map((comparison) => {
    const { baseReplayId, proposedReplayId, verdict, judgeRunId } = comparison;
    if (verdict !== null || baseReplayId === null || proposedReplayId === null)
      return comparison;
    if (judgeRunId !== null)
      return statuses.get(judgeRunId) === stopped
        ? { ...comparison, judgeRunId: null }
        : comparison;
    const ends = [statuses.get(baseReplayId), statuses.get(proposedReplayId)];
    const cutOff =
      ends.every((status) => status !== undefined && isFinished(status)) &&
      ends.includes(stopped);
    return cutOff
      ? { ...comparison, baseReplayId: null, proposedReplayId: null }
      : comparison;
  });
}

/**
 * The tests with every test of the round cut off by a stop reset to its start (KD-3): a test without a verdict
 * whose run of the round ended `stopped` loses its slot of the round, so the step starts its run again; a test whose
 * judge ended `stopped` loses its judge, so the step starts it again (judge-agent KD-4). A judged test, a running
 * one and the earlier rounds stay as they are.
 */
export function withStoppedTestsReset(
  tests: readonly TestRunTest[],
  round: number,
  statuses: RunStatuses,
): TestRunTest[] {
  return tests.map((test) => {
    const slot = test.rounds[round - 1];
    if (slot === undefined || slot.runId === null || slot.verdict !== null)
      return test;
    if (slot.judgeRunId !== null)
      return statuses.get(slot.judgeRunId) === stopped
        ? {
            ...test,
            rounds: test.rounds.toSpliced(round - 1, 1, {
              ...slot,
              judgeRunId: null,
            }),
          }
        : test;
    return statuses.get(slot.runId) === stopped
      ? { ...test, rounds: test.rounds.slice(0, round - 1) }
      : test;
  });
}
