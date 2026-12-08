import type {
  Comparison,
  ConversationTraining,
  TaskStatus,
  TestRunSummary,
  TrainerClosedReason,
  TrainingStatus,
} from '@overture-os/contracts';
import type { AgentRecordRow, TrainingRow } from '@overture-os/db';

/** A training's or test run's state from its `trainer` task's status (design-training.md). */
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
 * Why a trainer takes no message or retry now, `null` when it takes one (trainer-continue design-server.md, KD-1;
 * pure-decision.md): a test run's never does — the user answers its cards, and a finished one stays finished. A
 * training's is closed while it has not finished and for good once its agent is deleted; a finished one, at the cap,
 * stopped or failed included, takes a message: it revives.
 */
export function trainerClosedReason(facts: {
  readonly testRun: boolean;
  readonly rootStatus: TaskStatus;
  /** The trained agent is deleted. */
  readonly agentDeleted: boolean;
}): TrainerClosedReason | null {
  if (facts.testRun) return 'test_run';
  if (facts.agentDeleted) return 'agent_deleted';
  return trainingStatus(facts.rootStatus) === 'running' ? 'working' : null;
}

/**
 * The `training` field of a view of `agentId` (self-learning design-training.md;
 * design-test-run.md): the `trainings` row of the training the agent belongs to
 * (`trainingIdOf`). `agent` — the row's agent as `findAny` reads it, deleted ones too: its name stays, its
 * id only while it is not deleted. `run` — the test run's summary in its trainer's view, otherwise `null`;
 * `closedReason` — why the trainer takes no message now (trainer-continue design-server.md, KD-1); `round` —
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
