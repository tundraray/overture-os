import type {
  TaskStatus,
  TestRunPhase,
  TestRunTest,
} from '@overture-os/contracts';

/** The name the user knows round k (from 1) and its version by, whatever the version's number. */
export function roundName(k: number): string {
  return k === 1 ? 'first version' : `fix ${k - 1}`;
}

/** Every test has its verdict in round k (from 1); no tests — not judged. */
export function roundJudged(tests: readonly TestRunTest[], k: number): boolean {
  return (
    tests.length > 0 &&
    tests.every((test) => test.rounds[k - 1]?.verdict != null)
  );
}

/** A test did not pass round k (from 1). */
export function roundFailed(tests: readonly TestRunTest[], k: number): boolean {
  return tests.some((test) => test.rounds[k - 1]?.verdict !== 'passed');
}

/**
 * The phase of a test run from stored facts, by the rules in their order: `ended` — the trainer finished without an
 * agent,
 * was stopped, at the cap too, or failed. `versions` — the run's versions,
 * version 1 included; `fixTaskInProgress` — task 3 of the pool is in progress.
 */
export function testRunPhase(state: {
  /** The trainer's. */
  readonly status: TaskStatus;
  readonly agentId: string | null;
  readonly takenAgentId: string | null;
  readonly versions: number;
  readonly tests: readonly TestRunTest[];
  readonly fixTaskInProgress: boolean;
}): TestRunPhase {
  const { status, tests } = state;
  if (state.takenAgentId !== null) return 'taken';
  if (status === 'stopped' || status === 'failed') return 'ended';
  if (state.agentId === null) {
    return status === 'completed' ? 'ended' : 'dialog';
  }

  const rounds = Math.max(0, ...tests.map((test) => test.rounds.length));
  if (
    (rounds > 0 && !roundJudged(tests, rounds)) ||
    rounds < state.versions ||
    state.fixTaskInProgress
  ) {
    return 'working';
  }

  return 'result';
}
