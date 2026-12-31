import {
  TaskStatusSchema,
  type AttemptPair,
  type BaseReplay,
  type TaskStatus,
  type TestRunTest,
} from '@overture-os/contracts';
import type { TaskControl } from '@overture-os/runtime';

/** The statuses of a round's runs by their ids; a run missing here is left as it is. */
export type RunStatuses = ReadonlyMap<string, TaskStatus>;

const { stopped } = TaskStatusSchema.enum;

/** The statuses of the owner's runs `ids`. */
export async function runStatuses(
  tasks: Pick<TaskControl, 'get'>,
  ids: readonly string[],
  ownerId: string,
): Promise<RunStatuses> {
  const runs = await Promise.all(ids.map((id) => tasks.get(id, ownerId)));
  return new Map(runs.map((run) => [run.taskId, run.status]));
}

/**
 * The base's replays of a round with every replay a stop cut off reset to its start: a replay that ended `stopped`
 * loses its id, so the step starts it again. A running or
 * finished replay and an excluded task stay as they are.
 */
export function withStoppedBaseReset(
  baseReplays: readonly BaseReplay[],
  statuses: RunStatuses,
): BaseReplay[] {
  return baseReplays.map((replay) =>
    replay.replayId !== null && statuses.get(replay.replayId) === stopped
      ? { ...replay, replayId: null }
      : replay,
  );
}

/**
 * An attempt's pairs with every pair a stop cut off reset: a pair not decided yet whose judge ended `stopped`
 * loses its judge, so the step starts it again; one without a judge whose replay ended `stopped`
 * loses its replay. A decided pair and a pair whose runs still run stay as they are.
 */
export function withStoppedPairsReset(
  pairs: readonly AttemptPair[],
  statuses: RunStatuses,
): AttemptPair[] {
  return pairs.map((pair) => {
    if (pair.base !== null && pair.attempt !== null) return pair;
    if (pair.judgeRunId !== null) {
      return statuses.get(pair.judgeRunId) === stopped
        ? { ...pair, judgeRunId: null }
        : pair;
    }

    return pair.replayId !== null && statuses.get(pair.replayId) === stopped
      ? { ...pair, replayId: null, base: null, attempt: null }
      : pair;
  });
}

/**
 * The tests with every test of the round cut off by a stop reset to its start: a test without a verdict
 * whose run of the round ended `stopped` loses its slot of the round, so the step starts its run again; a test whose
 * judge ended `stopped` loses its judge, so the step starts it again. A judged test, a running
 * one and the earlier rounds stay as they are.
 */
export function withStoppedTestsReset(
  tests: readonly TestRunTest[],
  round: number,
  statuses: RunStatuses,
): TestRunTest[] {
  return tests.map((test) => {
    const slot = test.rounds[round - 1];
    if (slot?.runId == null || slot.verdict !== null) return test;
    if (slot.judgeRunId !== null) {
      return statuses.get(slot.judgeRunId) === stopped
        ? {
            ...test,
            rounds: test.rounds.toSpliced(round - 1, 1, {
              ...slot,
              judgeRunId: null,
            }),
          }
        : test;
    }

    return statuses.get(slot.runId) === stopped
      ? { ...test, rounds: test.rounds.slice(0, round - 1) }
      : test;
  });
}
