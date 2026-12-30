import { z } from 'zod';

import {
  FIX_TASK,
  roundFailed,
  roundJudged,
  testRunPhase,
} from '@overture-os/agents';
import {
  requestedRoundSubject,
  SessionTaskStatusSchema,
  ToolOutcomeSchema,
  type SessionTaskStatus,
  type TaskStatus,
  type TestRunPhase,
  type TestRunTest,
  type TestRunView,
} from '@overture-os/contracts';
import type { TrainingRow } from '@overture-os/db';

/**
 * The test run's rules its view and its summary share (create-and-test
 * design-trainer-dialog.md, KD-1, KD-9; pure-decision.md): pure functions over the row, the pool and the
 * trainer's history.
 */

/** An entry of the trainer's history, as any read of it gives one. */
interface TrainerEntry {
  readonly seq: number;
  readonly kind: string;
  readonly content: unknown;
}

/** A task of the test run's pool. */
export interface PoolTask {
  readonly number: number;
  readonly subject: string;
  readonly status: SessionTaskStatus;
}

const CallResultSchema = z.object({
  callId: z.string(),
  tool: z.string(),
  outcome: z.string(),
});

/** The successful calls of `tool` in the trainer's history, in order, with their call ids. */
export function successfulCalls<E extends TrainerEntry>(
  entries: readonly E[],
  tool: string,
): (E & { readonly callId: string })[] {
  return entries.flatMap((entry) => {
    if (entry.kind !== 'tool_result') return [];
    const result = CallResultSchema.safeParse(entry.content);
    return result.success &&
      result.data.tool === tool &&
      result.data.outcome === ToolOutcomeSchema.enum.success
      ? [{ ...entry, callId: result.data.callId }]
      : [];
  });
}

/** The phase of a test run (KD-1) from its row, its trainer's status, its pool and the number of versions it proposed. */
export function runPhase(run: {
  readonly row: TrainingRow;
  readonly status: TaskStatus;
  readonly pool: readonly PoolTask[];
  readonly proposed: number;
}): TestRunPhase {
  const { row } = run;
  return testRunPhase({
    status: run.status,
    agentId: row.agentId,
    takenAgentId: row.takenAgentId,
    versions: (row.baseVersionId === null ? 0 : 1) + run.proposed,
    tests: row.tests,
    fixTaskInProgress: run.pool.some(
      (task) =>
        task.number === FIX_TASK &&
        task.status === SessionTaskStatusSchema.enum.in_progress,
    ),
  });
}

/** Round `round` was asked for by the user: the pool holds the task it adds (KD-7, plan Notes 3.7). */
export function requestedRound(
  pool: readonly PoolTask[],
  round: number,
): boolean {
  return pool.some((task) => task.subject === requestedRoundSubject(round));
}

/**
 * What became of the automatic fix: `not_needed` — every test passed round 1, whatever the user asked for later; `nothing_to_fix` — the trainer closed
 * the fix without a version.
 */
export function fixSkipped(run: {
  readonly tests: readonly TestRunTest[];
  /** The number of versions the run proposed. */
  readonly proposed: number;
  readonly fixClosed: boolean;
}): TestRunView['fixSkipped'] {
  if (!roundJudged(run.tests, 1)) return null;
  if (!roundFailed(run.tests, 1)) return 'not_needed';
  return run.fixClosed && run.proposed === 0 ? 'nothing_to_fix' : null;
}
