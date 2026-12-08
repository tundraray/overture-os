import type { Logger } from '@overture-os/common';
import {
  Db,
  RuntimeModelCallsRepository,
  TrainingsRepository,
} from '@overture-os/db';
import { TaskControl, withTxRetry } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import { AGENTS_LOGGER } from '../agents.tokens';
import { trainingTasks } from './training-tree';

/**
 * The spending cap of a training (self-learning design-training.md KD-5, Flow 3), asked before every model call of
 * its trainer and the agents below it. The spend is the token ledger summed over those tasks (`trainingTasks`), never
 * the chat's above a test run, read from the database, so a restart does not reset it; the cap is the one copied into the training row at its start.
 */
@Injectable()
export class TrainingBudget {
  private readonly logger: Logger;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(TrainingsRepository)
    private readonly trainings: Pick<
      TrainingsRepository,
      'find' | 'markCapped'
    >,
    @Inject(RuntimeModelCallsRepository)
    private readonly modelCalls: Pick<RuntimeModelCallsRepository, 'sumTasks'>,
    @Inject(TaskControl)
    private readonly tasks: Pick<TaskControl, 'listTree' | 'stop'>,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.training-budget' });
  }

  /**
   * Asked before every model call of a training (`BaseAgent.callModel`): resolves below the cap. At the cap the
   * budget has stopped the training and cut off the calling step, which leaves without writes: the call is refused with
   * an error, and the model is not called.
   */
  async ensure(request: {
    readonly trainingId: string;
    readonly rootId: string;
    readonly ownerId: string;
    readonly taskId: string;
    readonly model: string;
    readonly logger: Logger;
  }): Promise<void> {
    if ((await this.check(request)) === 'allowed') return;
    request.logger.warn('model call refused: training cap reached', {
      trainingId: request.trainingId,
      rootId: request.rootId,
      taskId: request.taskId,
      model: request.model,
    });
    throw new Error(`Training ${request.trainingId} reached its spending cap`);
  }

  /**
   * `allowed` below the cap. At the cap one transaction stops the tree from its root as the starter and marks the
   * training row; the mark goes only with the stop that stopped the root, so a tree stopped by hand or by a
   * concurrent check gets none. Either way the answer is `capped` and no call starts.
   */
  private async check({
    trainingId,
    rootId,
    ownerId,
  }: {
    readonly trainingId: string;
    readonly rootId: string;
    readonly ownerId: string;
  }): Promise<'allowed' | 'capped'> {
    const training = await this.trainings.find(trainingId);
    if (training === undefined)
      throw new Error(`Training ${trainingId} has no training row`);
    const spentUsd = await this.modelCalls.sumTasks(
      trainingTasks(await this.tasks.listTree(rootId, ownerId), trainingId),
    );
    if (Number(spentUsd) < Number(training.capUsd)) return 'allowed';
    // The stop writes the trainer first and goes down the tree (runtime CLAUDE.md, row order); a child's end writes
    // up to the root, so the two can deadlock — `withTxRetry` repeats this transaction after `40P01`.
    const stoppedIds = await withTxRetry(
      {
        db: this.db,
        logger: this.logger,
        operation: 'training.cap',
        taskId: trainingId,
      },
      async () => {
        const stopped = await this.tasks.stop(trainingId, ownerId);
        // `stop` lists the trainer first only when this transaction stopped it.
        if (stopped[0] === trainingId)
          await this.trainings.markCapped(trainingId);
        return stopped;
      },
    );
    this.logger.info('training cap reached', {
      trainingId,
      rootId,
      ownerId,
      spentUsd,
      capUsd: training.capUsd,
      stoppedIds,
      marked: stoppedIds[0] === trainingId,
    });
    return 'capped';
  }
}
