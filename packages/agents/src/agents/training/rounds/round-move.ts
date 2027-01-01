import {
  SessionTaskStatusSchema,
  type Attempt,
  type BaseReplay,
} from '@overture-os/contracts';
import type { SessionTask, TrainingRow } from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

import { attemptTaskNumbers, poolWrite } from '../pool';
import type { Trainer } from '../trainer';

const { completed } = SessionTaskStatusSchema.enum;

/** The round's attempt without an outcome — at most one is open — if any; attempts of earlier rounds never count. */
export function openAttemptOf(
  training: Pick<TrainingRow, 'round' | 'attempts'>,
): Attempt | undefined {
  return training.attempts.find(
    (attempt) => attempt.round === training.round && attempt.outcome === null,
  );
}

/** Who does a training's next step. */
export type TrainingMove = 'model' | 'code';

/**
 * The hand-over of a training's round between the model and code, from stored facts of its latest round only: a
 * round with its end, or a message of the user after the round's start, is the model's, whatever its attempts and
 * replays; otherwise code replays the base, assesses an attempt with a version and sums the round up, and the model
 * proposes the open attempt's version until it closes its proposal or the window's rest reaches the reserve.
 */
export function trainingMove(facts: {
  readonly training: Pick<TrainingRow, 'round' | 'attempts' | 'roundEnds'>;
  readonly userMessage: boolean;
  /** The open attempt's proposal task is completed. */
  readonly proposalClosed: boolean;
  /** The window's rest is no more than the spend of the round's base replays. */
  readonly reserveReached: boolean;
}): TrainingMove {
  const { training } = facts;
  if ((training.roundEnds[training.round - 1] ?? null) !== null) return 'model';
  if (facts.userMessage) return 'model';

  const open = openAttemptOf(training);
  if (open === undefined || open.versionId !== null) return 'code';

  return facts.proposalClosed || facts.reserveReached ? 'code' : 'model';
}

/** Whether the model closed the proposal task of the attempt. */
export function proposalClosed(
  pool: readonly SessionTask[],
  attempt: Pick<Attempt, 'number'>,
): boolean {
  const [proposal] = attemptTaskNumbers(pool, attempt.number);
  return pool.some(
    (task) => task.number === proposal && task.status === completed,
  );
}

/** The training's spend and the spend of the round's base replays. */
export interface RoundSpend {
  readonly spentUsd: number;
  readonly baseReplaysUsd: number;
}

/** Reads the round's spend from the ledger: the training's whole tree and, in it, each base replay with its subagents. */
export async function roundSpend(
  trainer: Pick<Trainer, 'modelCallRows'>,
  ctx: Pick<StepContext, 'taskId'>,
  baseReplays: readonly BaseReplay[],
): Promise<RoundSpend> {
  const replays = baseReplays.flatMap((replay) => replay.replayId ?? []);
  const costs = await trainer.modelCallRows.sumRuns([ctx.taskId, ...replays]);
  return {
    spentUsd: costs.get(ctx.taskId)!,
    baseReplaysUsd: replays.reduce((sum, id) => sum + costs.get(id)!, 0),
  };
}

/**
 * The writes of the step that delivers a user's message into a round stopped, capped or failed before its end: the
 * end `stopped`, and the round's attempt without a version taken out of the attempts with its pool tasks. The caller
 * passes the training row and the pool its step read, for a round without its end.
 */
export async function stopRound(
  trainer: Pick<Trainer, 'trainingRows' | 'sessionTaskRows'>,
  ctx: Pick<StepContext, 'logger'>,
  row: TrainingRow,
  pool: readonly SessionTask[],
): Promise<void> {
  const open = openAttemptOf(row);
  const dropped = open?.versionId === null ? open : undefined;

  await trainer.trainingRows.update(row.id, {
    roundEnds: row.roundEnds.toSpliced(row.round - 1, 1, 'stopped'),
    attempts: row.attempts.filter((attempt) => attempt !== dropped),
  });

  if (dropped !== undefined) {
    await trainer.sessionTaskRows.write(
      row.id,
      poolWrite(pool, { deleted: attemptTaskNumbers(pool, dropped.number) }),
    );
  }

  ctx.logger.info('training round stopped', {
    trainingId: row.id,
    round: row.round,
    droppedAttempt: dropped?.number ?? null,
  });
}
