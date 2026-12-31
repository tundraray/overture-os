import type { Logger } from '@overture-os/common';
import type {
  RuntimeModelCallsRepository,
  SettingsRepository,
  TrainingsRepository,
} from '@overture-os/db';
import type { Task } from '@overture-os/runtime';

import type { History } from '../../session';
import type { AccessGate } from '../../shared';

import { selfLearningSettings } from './self-learning-settings';
import { runTasks } from './training-tree';

/** What the revival of a test run's trainer by its chat works with. */
export interface TrainerRevivalDeps {
  readonly access: Pick<AccessGate, 'mayTrainOwnAgents'>;
  readonly history: Pick<History, 'lastMessage'>;
  readonly trainingRows: Pick<
    TrainingsRepository,
    'find' | 'runningTestRun' | 'update'
  >;
  readonly modelCalls: Pick<RuntimeModelCallsRepository, 'sumTasks'>;
  readonly settingsRows: Pick<SettingsRepository, 'read'>;
  readonly logger: Logger;
}

/** What is read before the commit that revives the trainer. */
export interface RevivalTerms {
  readonly mayTrain: boolean;
  /** The spending cap of the settings: the size of a new window. */
  readonly trainingCapUsd: number;
}

export async function revivalTerms(
  { access, settingsRows }: TrainerRevivalDeps,
  ownerId: string,
): Promise<RevivalTerms> {
  return {
    mayTrain: await access.mayTrainOwnAgents(ownerId),
    trainingCapUsd: (await selfLearningSettings(settingsRows)).trainingCapUsd,
  };
}

/** What the model reads when the user already has a working test run, at a start and at a revival alike. */
export function testRunRunningText(title: string | null): string {
  return `The user already creates and tests an agent in the conversation "${title ?? ''}": it must finish or be stopped first.`;
}

/** Opens a new spend window of a training or a test run: what it has spent plus the cap of the settings. */
export async function openSpendWindow(
  deps: Pick<TrainerRevivalDeps, 'logger'> & {
    readonly trainingRows: Pick<TrainingsRepository, 'update'>;
  },
  window: {
    readonly trainingId: string;
    readonly ownerId: string;
    readonly spentUsd: number;
    readonly trainingCapUsd: number;
  },
): Promise<void> {
  const { trainingId, ownerId, spentUsd, trainingCapUsd } = window;
  const capUsd = spentUsd + trainingCapUsd;
  await deps.trainingRows.update(trainingId, { capUsd, cappedAt: null });

  deps.logger.info('trainer spend window opened', {
    trainingId,
    ownerId,
    spentUsd,
    capUsd,
  });
}

/**
 * Checks the revival of a finished trainer by a message of its chat, in the commit that sends the message; answers why
 * it is refused, or `null` when the trainer may go on. A message the user wrote after the trainer finished opens a new
 * spend window. Without one only a completed run below its cap goes on, in the same window: the chat's model neither
 * gives itself a budget nor continues a run that was stopped or failed.
 */
export async function admitTrainerRevival(
  deps: TrainerRevivalDeps,
  {
    trainer,
    finishedAt,
    chatId,
    ownerId,
    tree,
    terms,
  }: {
    readonly trainer: Pick<Task, 'taskId' | 'status'>;
    readonly finishedAt: Date;
    readonly chatId: string;
    readonly ownerId: string;
    readonly tree: readonly Task[];
    readonly terms: RevivalTerms;
  },
): Promise<string | null> {
  const trainingId = trainer.taskId;

  const refused = (reason: string, text: string): string => {
    deps.logger.info('trainer revival refused', {
      trainingId,
      ownerId,
      reason,
    });

    return text;
  };

  if (!terms.mayTrain) {
    return refused(
      'training_forbidden',
      'The user no longer has the right to train their own agents, so the trainer cannot continue.',
    );
  }

  const running = await deps.trainingRows.runningTestRun(ownerId);
  if (running !== undefined) {
    return refused('test_run_running', testRunRunningText(running.title));
  }

  const spentUsd = Number(
    await deps.modelCalls.sumTasks(runTasks(tree, trainingId)),
  );

  const last = await deps.history.lastMessage(chatId);
  if (
    last !== undefined &&
    last.content.trackerTaskId === undefined &&
    last.createdAt > finishedAt
  ) {
    await openSpendWindow(deps, {
      trainingId,
      ownerId,
      spentUsd,
      trainingCapUsd: terms.trainingCapUsd,
    });

    return null;
  }

  const training = await deps.trainingRows.find(trainingId);
  if (training === undefined) {
    throw new Error(`Training ${trainingId} has no training row`);
  }

  return trainer.status === 'completed' && spentUsd < training.capUsd
    ? null
    : refused(
        'awaits_user',
        'The run continues only after the next message of the user.',
      );
}
