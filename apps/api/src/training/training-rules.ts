import type {
  Comparison,
  ConversationTraining,
  TaskStatus,
  TestRunPhase,
  TestRunSummary,
  TrainerClosedReason,
  TrainingStatus,
} from '@overture-os/contracts';
import type { AgentRecordRow, TrainingRow } from '@overture-os/db';

/** A training's state from its root task's status (design-training.md). */
export function trainingStatus(root: TaskStatus): TrainingStatus {
  switch (root) {
    case 'completed':
      return 'done';
    case 'failed':
    case 'stopped':
      return root;
    default:
      return 'running';
  }
}

/**
 * Who may train an agent and switch on its training's version (design-training.md, KD-8; plugins KD-7;
 * pure-decision.md): its author — for a plugin's agent the one who leads the plugin — with the right to train own
 * agents; a holder of the right to train any agent when the agent is in the panel — a built-in agent or a
 * plugin's agent. The admin right alone is no training right.
 */
export function canTrain(
  rights: { readonly trainOwn: boolean; readonly trainAny: boolean },
  agent: { readonly isAuthor: boolean; readonly inPanel: boolean },
): boolean {
  return (
    (agent.isAuthor && rights.trainOwn) || (agent.inPanel && rights.trainAny)
  );
}

/**
 * The recommendation, computed on read (KD-7): for a `done` training with a proposed version — more wins than
 * losses; otherwise `null`, so a training stopped by hand or at the cap shows none.
 */
export function recommendation(
  status: TrainingStatus,
  hasVersion: boolean,
  comparisons: readonly Comparison[],
): boolean | null {
  if (status !== 'done' || !hasVersion) return null;
  const count = (verdict: Comparison['verdict']) =>
    comparisons.filter((comparison) => comparison.verdict === verdict).length;
  return count('proposed_better') > count('base_better');
}

/**
 * Why a trainer's conversation takes no message or retry now, `null` when it takes one (trainer-continue
 * design-server.md, KD-1; pure-decision.md): one rule for a training and a test run. Closed while a training's root
 * has not finished, and for good once a test run's agent is taken or the trained or created agent is deleted. A test
 * run takes a message in every other phase: one sent during a round waits in the history and the trainer answers it
 * after the round's result. A finished trainer, at the cap, stopped or failed included, takes a message: it revives.
 */
export function trainerClosedReason(facts: {
  readonly rootStatus: TaskStatus;
  /** The test run's phase; `null` for a training. */
  readonly testRunPhase: TestRunPhase | null;
  /** The trained agent, or the one the test run created, is deleted. */
  readonly agentDeleted: boolean;
}): TrainerClosedReason | null {
  const { testRunPhase } = facts;
  if (testRunPhase === 'taken') return 'taken';
  if (facts.agentDeleted) return 'agent_deleted';
  const working =
    testRunPhase === null && trainingStatus(facts.rootStatus) === 'running';
  return working ? 'working' : null;
}

/**
 * The `training` field of a view of `agentId` (self-learning design-training.md;
 * design-test-run.md): the `trainings` row of its tree's root, which exists only when
 * the root is a `trainer` task. `agent` — the row's agent as `findAny` reads it, deleted ones too: its name stays, its
 * id only while it is not deleted. `run` — the test run's summary in its own conversation's view, otherwise `null`;
 * `closedReason` — why the tree's trainer takes no message now (trainer-continue design-server.md, KD-1); `round` —
 * a training's latest round, `null` in a test run.
 */
export function trainingOf(
  row: TrainingRow | undefined,
  agentId: string,
  agent: Pick<AgentRecordRow, 'name' | 'deletedAt'> | undefined,
  run: TestRunSummary | null,
  closedReason: TrainerClosedReason | null,
): ConversationTraining {
  if (row === undefined) return null;
  const testRun = row.description !== null;
  return {
    agentId:
      agent !== undefined && agent.deletedAt === null ? row.agentId : null,
    trainingId: row.id,
    isRoot: row.id === agentId,
    testRun,
    run,
    closedReason,
    agentName: agent?.name ?? null,
    round: testRun ? null : row.round,
  };
}
