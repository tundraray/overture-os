import type { Logger } from '@overture-os/common';
import type { TrainingsRepository } from '@overture-os/db';

/** What the revival of a test run's trainer by its chat works with. */
export interface TrainerRevivalDeps {
  readonly trainingRows: Pick<TrainingsRepository, 'runningTestRun'>;
  readonly logger: Logger;
}

/** What the model reads when the user already has a working test run, at a start and at a revival alike. */
export function testRunRunningText(title: string | null): string {
  return `The user already creates and tests an agent in the conversation "${title ?? ''}": it must finish or be stopped first.`;
}

/**
 * Why a message of its chat may not revive a finished trainer, or `null` when it may; asked in the commit that sends
 * the message. `mayTrain` — the user's right to train own agents now.
 */
export async function refuseTrainerRevival(
  { trainingRows, logger }: TrainerRevivalDeps,
  {
    trainingId,
    ownerId,
    mayTrain,
  }: {
    readonly trainingId: string;
    readonly ownerId: string;
    readonly mayTrain: boolean;
  },
): Promise<string | null> {
  const running = mayTrain
    ? await trainingRows.runningTestRun(ownerId)
    : undefined;

  if (mayTrain && running === undefined) return null;

  logger.info('trainer revival refused', {
    trainingId,
    ownerId,
    reason: mayTrain ? 'test_run_running' : 'training_forbidden',
  });

  return running === undefined
    ? 'The user no longer has the right to train their own agents, so the trainer cannot continue.'
    : testRunRunningText(running.title);
}
