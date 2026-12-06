import type {
  TaskStatus,
  TestRunPhase,
  TestRunTest,
} from '@overture-os/contracts';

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
 * The phase of a test run from stored facts, by rules 1–5 in their order (KD-1). `versions` — the run's versions,
 * version 1 included; `fixTaskInProgress` — task 3 of the pool is in progress.
 */
export function testRunPhase(state: {
  readonly rootStatus: TaskStatus;
  readonly capped: boolean;
  readonly agentId: string | null;
  readonly takenAgentId: string | null;
  readonly versions: number;
  readonly tests: readonly TestRunTest[];
  readonly fixTaskInProgress: boolean;
}):
  | { readonly phase: Exclude<TestRunPhase, 'ended'> }
  | {
      readonly phase: 'ended';
      readonly reason: 'capped' | 'stopped' | 'failed';
    } {
  const { rootStatus, tests } = state;
  if (state.takenAgentId !== null) return { phase: 'taken' };
  if (rootStatus === 'stopped' || rootStatus === 'failed')
    return { phase: 'ended', reason: state.capped ? 'capped' : rootStatus };
  if (state.agentId === null) return { phase: 'dialog' };
  const rounds = Math.max(0, ...tests.map((test) => test.rounds.length));
  if (
    (rounds > 0 && !roundJudged(tests, rounds)) ||
    rounds < state.versions ||
    state.fixTaskInProgress
  )
    return { phase: 'working' };
  return { phase: 'result' };
}
