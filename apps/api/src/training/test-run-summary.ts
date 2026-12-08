import {
  TEST_RUN_TOOLS,
  TRAINER_TOOLS,
  type HistoryEntry,
  type TaskStatus,
  type TestRunSummary,
} from '@overture-os/contracts';
import { roundJudged } from '@overture-os/agents';
import type { TrainingRow } from '@overture-os/db';
import {
  type PoolTask,
  requestedRound,
  runPhase,
  successfulCalls,
} from './test-run-rules';
import { trainingStatus } from './training-rules';

const CREATE_AGENT_TOOL = TEST_RUN_TOOLS[3];
const PROPOSE_VERSION_TOOL = TRAINER_TOOLS[5];

/** The tools whose successful results `testRunSummary` reads: each starts a round. */
export const TEST_RUN_SUMMARY_TOOLS = [CREATE_AGENT_TOOL, PROPOSE_VERSION_TOOL];

/**
 * The summary of a test run in its trainer's history view (create-and-test design-trainer-dialog.md, KD-9;
 * pure-decision.md): the phase, the task in progress, the agent and the rounds with the call that started each — all
 * derived from the row, the pool, the run's versions and the trainer's history.
 */
export function testRunSummary(run: {
  readonly row: TrainingRow;
  /** The trainer's. */
  readonly status: TaskStatus;
  readonly pool: readonly PoolTask[];
  /** The versions the run proposed, version 1 not included. */
  readonly proposed: number;
  /** The created agent's row, deleted or not; `undefined` without one. */
  readonly agent:
    { readonly name: string; readonly deletedAt: Date | null } | undefined;
  readonly takenAgent: { readonly name: string } | undefined;
  readonly entries: readonly HistoryEntry[];
}): TestRunSummary {
  const { row, status, pool, proposed } = run;
  return {
    phase: runPhase({ row, status, pool, proposed }),
    status: trainingStatus(status),
    capped: row.cappedAt !== null,
    step:
      pool.filter((task) => task.status === 'in_progress').at(-1)?.subject ??
      null,
    agent:
      row.agentId === null || run.agent === undefined
        ? null
        : {
            id: row.agentId,
            name: run.agent.name,
            deleted: run.agent.deletedAt !== null,
          },
    rounds: roundsOf(run),
    taken:
      row.takenAgentId === null || run.takenAgent === undefined
        ? null
        : { agentId: row.takenAgentId, name: run.takenAgent.name },
  };
}

/** Round k is on version k: round 1 started by `create_agent`, round 2 by `propose_version`. */
function roundsOf({
  row,
  pool,
  entries,
  proposed,
}: Parameters<typeof testRunSummary>[0]): TestRunSummary['rounds'] {
  if (row.baseVersionId === null) return [];
  const starts = [
    successfulCalls(entries, CREATE_AGENT_TOOL)[0],
    ...successfulCalls(entries, PROPOSE_VERSION_TOOL),
  ].slice(0, 1 + proposed);
  return starts.map((start, index) => {
    const round = index + 1;
    if (start === undefined)
      throw new Error(
        `Round ${round} of test run ${row.id} has no starting call`,
      );
    const judged = roundJudged(row.tests, round);
    return {
      startCallId: start.callId,
      passed: judged
        ? row.tests.filter(
            (test) => test.rounds[round - 1]?.verdict === 'passed',
          ).length
        : null,
      total: judged ? row.tests.length : null,
      requested: round > 1 && requestedRound(pool, round),
    };
  });
}
