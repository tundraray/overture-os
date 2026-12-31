import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  RuntimeFailureReasonSchema,
  TaskStatusSchema,
} from '@overture-os/contracts';
import {
  Db,
  RuntimeTasksRepository,
  type RuntimeTaskRow,
} from '@overture-os/db';

import type { Clock } from '../clock';
import { CrashPoints } from '../crash-points';
import { Inbox, toStepMessage } from '../messaging/inbox';
import type { RuntimeConfig } from '../runtime-config';
import { CLOCK, RUNTIME_CONFIG, RUNTIME_LOGGER } from '../runtime.tokens';
import { HandlerRegistry } from '../steps/handler.registry';
import { RunningTaskRegistry } from '../tasks/running-task.registry';
import {
  taskEndLog,
  taskLogFields,
  writeHeld,
  type EndedTask,
} from '../tasks/task-end';
import { TaskEnder } from '../tasks/task-ender';
import { Tasks } from '../tasks/tasks';
import { withTxRetry } from '../tasks/transaction-retry';

import { WorkerLoop } from './worker-loop';

const { queued, running, failed } = TaskStatusSchema.enum;

/** What the sweeper did with one lost task. */
type Recovery =
  | { kind: 'requeued'; row: RuntimeTaskRow }
  | { kind: 'exhausted'; ended: EndedTask }
  /** The step was written meanwhile. */
  | { kind: 'skipped' };

/**
 * Recovery of lost steps: at the start and then every `RUNTIME_REAPER_MS`. One process
 * executes steps, so a `running` task of a type registered here whose step this process does not
 * execute (`RunningTaskRegistry`) is lost: the process that claimed it crashed, or its step ended
 * without its write (the database was unreachable). The task returns to `queued` with
 * `recoveries + 1` and `attempt + 1`, so that a new claim runs the step again.
 * Once the step was lost `RUNTIME_MAX_RECOVERIES` times in a row, the task is `failed` with
 * `recovery_exhausted` and its parent is told; its pending messages go with the failure, so only a
 * new message revives it. No handler is called; each task is one transaction.
 */
@Injectable()
export class RecoverySweeper {
  private readonly loop: WorkerLoop;
  private readonly logger: Logger;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(RUNTIME_CONFIG) private readonly config: RuntimeConfig,
    @Inject(CLOCK) clock: Clock,
    @Inject(RUNTIME_LOGGER) runtimeLogger: Logger,
    @Inject(Tasks) private readonly tasks: Tasks,
    @Inject(RuntimeTasksRepository)
    private readonly taskRows: RuntimeTasksRepository,
    @Inject(Inbox) private readonly inbox: Inbox,
    @Inject(TaskEnder) private readonly ender: TaskEnder,
    @Inject(CrashPoints) private readonly crashPoints: CrashPoints,
    @Inject(HandlerRegistry) private readonly handlers: HandlerRegistry,
    @Inject(RunningTaskRegistry) private readonly running: RunningTaskRegistry,
  ) {
    this.logger = runtimeLogger.child({ worker: 'sweeper' });

    this.loop = new WorkerLoop({
      name: 'sweeper',
      periodMs: config.reaperMs,
      pollMs: config.pollMs,
      clock,
      logger: this.logger,
      pass: () => this.sweep(),
    });
  }

  start(): void {
    this.loop.start();
  }

  shutdown(): Promise<void> {
    return this.loop.stop();
  }

  /** One pass over the `running` tasks; never leaves work for an immediate next pass. */
  private async sweep(): Promise<boolean> {
    const types = this.handlers.types();
    if (types.length === 0) return false;

    const claimed = await this.taskRows.listRunning(types);

    for (const task of claimed) {
      if (!this.running.isRunning(task.taskId, task.attempt)) {
        await this.recover(task);
      }
    }

    return false;
  }

  private async recover(lost: {
    taskId: string;
    attempt: number;
  }): Promise<void> {
    const startedAt = Date.now();

    const recovery = await withTxRetry(
      {
        db: this.db,
        logger: this.logger,
        operation: 'sweeper.recover',
        taskId: lost.taskId,
      },
      () => this.recoverIn(lost),
    );

    const fields = {
      taskId: lost.taskId,
      attempt: lost.attempt,
      durationMs: Date.now() - startedAt,
    };

    switch (recovery.kind) {
      case 'skipped':
        this.logger.debug('lost step not recovered: it was written meanwhile', {
          ...fields,
          outcome: 'skipped',
        });

        return;
      case 'requeued':
        this.logger.warn(
          'lost step requeued: no step of this process runs the task',
          {
            ...fields,
            ...taskLogFields(recovery.row),
            lostAttempt: lost.attempt,
            from: running,
            to: recovery.row.status,
            cause: 'recovery',
            recoveries: recovery.row.recoveries,
            outcome: 'requeued',
          },
        );

        this.crashPoints.hit('sweeper.after-requeue');
        return;
      case 'exhausted':
        this.ender.cutOff(recovery.ended.stopped, 'stopped');

        for (const record of recovery.ended.ends.map(taskEndLog)) {
          this.logger[record.level]('task ended', record.fields);
        }

        this.logger.error('task failed: its step was lost too many times', {
          ...fields,
          ...taskLogFields(recovery.ended.row),
          lostAttempt: lost.attempt,
          maxRecoveries: this.config.maxRecoveries,
          reason: RuntimeFailureReasonSchema.enum.recovery_exhausted,
          outcome: 'failed',
          stoppedIds: recovery.ended.stopped.map((task) => task.taskId),
        });

        return;
    }
  }

  private async recoverIn(lost: {
    taskId: string;
    attempt: number;
  }): Promise<Recovery> {
    const task = await this.tasks.hold({
      taskId: lost.taskId,
      from: [running],
      attempt: lost.attempt,
    });

    if (!task) return { kind: 'skipped' };

    if (task.recoveries >= this.config.maxRecoveries) {
      // Which messages the last lost step was handed is not known here: every pending one goes with
      // the failure, and only a message written after this end revives the task.
      const pending = await this.inbox.loadPending(task.taskId);

      const ended = await this.ender.end(task, {
        status: failed,
        failure: {
          reason: RuntimeFailureReasonSchema.enum.recovery_exhausted,
          message: `The step was lost ${task.recoveries + 1} times in a row`,
        },
        fields: { recoveries: 0 },
        fence: true,
        delivers: pending.map(toStepMessage),
        cause: 'recovery',
      });

      return { kind: 'exhausted', ended };
    }

    const row = await writeHeld(this.tasks, task, {
      kind: 'set',
      status: queued,
      fields: { recoveries: task.recoveries + 1 },
      fence: true,
    });

    return { kind: 'requeued', row };
  }
}
