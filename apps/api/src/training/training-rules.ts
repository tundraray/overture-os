import type {
  AssessedAttempt,
  Attempt,
  ConversationTraining,
  TaskStatus,
  TestRunSummary,
  TrainerClosedReason,
  TrainingStatus,
} from '@overture-os/contracts';
import { trainingStatus } from '@overture-os/agents';
import type { AgentRecordRow, TrainingRow } from '@overture-os/db';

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
 * The attempt of a training's latest round its starter may switch on with the version `versionId` (pure-decision.md):
 * none while the trainer works, for a version of no assessed attempt of the round, or once an attempt of the round is
 * on.
 */
export function activatableAttempt(facts: {
  readonly status: TrainingStatus;
  readonly round: number;
  readonly attempts: readonly Attempt[];
  readonly versionId: string;
}): AssessedAttempt | undefined {
  if (facts.status === 'running') return undefined;
  const round = facts.attempts.filter(
    (attempt) => attempt.round === facts.round,
  );
  if (round.some((attempt) => attempt.activatedAt !== null)) return undefined;
  return round.find(
    (attempt): attempt is AssessedAttempt =>
      attempt.versionId === facts.versionId && attempt.outcome !== null,
  );
}

/**
 * What an activation does with one skill pair of the version (pure-decision.md): a draft record whose pinned
 * version this training wrote is switched on at that version; any other record stays as it is when the starter may
 * attach it to this agent, otherwise the activation is refused.
 */
export function pinActivation(facts: {
  readonly trainingId: string;
  /** The pinned version: the training that wrote it and whether its record has no active version. */
  readonly skill: {
    readonly trainingId: string | null;
    readonly draft: boolean;
  };
  /** The record is among the skills the starter may attach to this agent. */
  readonly attachable: boolean;
}): 'activate' | 'keep' | 'unavailable' {
  if (facts.skill.draft && facts.skill.trainingId === facts.trainingId)
    return 'activate';
  return facts.attachable ? 'keep' : 'unavailable';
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
