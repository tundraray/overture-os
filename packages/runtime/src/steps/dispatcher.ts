import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  RuntimeFailureReasonSchema,
  TaskStatusSchema,
} from '@overture-os/contracts';
import {
  DATABASE_CONNECTION,
  Db,
  // oxlint-disable-next-line no-restricted-imports -- the db package's one LISTEN, not a table (KD-6 bans tables).
  listenChannel,
  RuntimeTasksRepository,
  SettingsRepository,
  type DatabaseConnection,
  type RuntimeInboxRow,
  type RuntimeTaskRow,
} from '@overture-os/db';

import type { CancelTimer, Clock } from '../clock';
import { CrashPoints } from '../crash-points';
import { Inbox } from '../messaging/inbox';
import type { RuntimeConfig } from '../runtime-config';
import { CLOCK, RUNTIME_CONFIG, RUNTIME_LOGGER } from '../runtime.tokens';
import { readRunningLimit } from '../tasks/running-limit';
import {
  RunningTaskRegistry,
  type RunningStepHandle,
} from '../tasks/running-task.registry';
import { RUNTIME_TREE_CHANNEL, Tasks } from '../tasks/tasks';
import { withTxRetry } from '../tasks/transaction-retry';
import { backoffDelay } from '../workers/worker-loop';

import { HandlerRegistry } from './handler.registry';
import { StepCommitter } from './step-commit';
import { TaskStepContext } from './step-context';
import type { StepResult } from './step-contract';

const { queued, running } = TaskStatusSchema.enum;
const FAILURE = RuntimeFailureReasonSchema.enum;

/** How the handler's step ended, as the dispatcher saw it. */
type Execution =
  | { kind: 'returned'; result: StepResult }
  | { kind: 'threw'; error: unknown }
  /** `RUNTIME_STEP_MS` passed first. */
  | { kind: 'timed_out' }
  /** Shutdown, and the handler did not return a result within `RUNTIME_SHUTDOWN_GRACE_MS`. */
  | { kind: 'shut_down' };

/** The handler's own end, without the dispatcher's limits. */
type HandlerEnd = Extract<Execution, { kind: 'returned' | 'threw' }>;

/**
 * A claimed step: the task row after the claim, the messages pending at its start and the step's
 * entry among the running ones.
 */
interface ClaimedTask {
  task: RuntimeTaskRow;
  messages: RuntimeInboxRow[];
  handle: RunningStepHandle;
}

/** A promise with its resolve, to race the shutdown against steps in flight. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/**
 * Execution of steps (Flow 1, Flow 2). A tick — at least every `RUNTIME_POLL_MS`, sooner on any
 * NOTIFY of `runtime_tree` or when a slot frees — claims while slots (`RUNTIME_CONCURRENCY`) are
 * free the oldest `queued` task of a type registered here: a plain read, then the guarded claim
 * re-checks `queued`. Each step runs its handler outside any
 * transaction with a signal (a stop or an interrupt, step limit, shutdown) and ends in the commit
 * transaction, or — exception, step limit, shutdown — in a guarded write that
 * raises the attempt, so that a late result and `guard` of the step are fenced (Invariant 1).
 */
@Injectable()
export class Dispatcher {
  private started = false;
  /** Slots taken by claims in flight and running steps. */
  private busySlots = 0;
  private readonly steps = new Set<Promise<void>>();
  private cancelTick: CancelTimer | undefined;
  private tickInFlight: Promise<void> | undefined;
  private tickRequested = false;
  private loopFailures = 0;
  private releaseListener: (() => void) | undefined;
  /** Who hears the `runtime_tree` notifications of the process's one listener besides the dispatcher. */
  private readonly treeSubscribers = new Set<(payload: string) => void>();
  private shutdownSignal = deferred();
  private readonly logger: Logger;

  constructor(
    @Inject(Db) private readonly db: Db,
    /** One of the connections of its pool LISTENs. */
    @Inject(DATABASE_CONNECTION)
    private readonly connection: DatabaseConnection,
    @Inject(RUNTIME_CONFIG) private readonly config: RuntimeConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RUNTIME_LOGGER) logger: Logger,
    @Inject(HandlerRegistry) private readonly handlers: HandlerRegistry,
    @Inject(Tasks) private readonly tasks: Tasks,
    @Inject(RuntimeTasksRepository)
    private readonly taskRows: RuntimeTasksRepository,
    @Inject(Inbox) private readonly inbox: Inbox,
    @Inject(RunningTaskRegistry) private readonly running: RunningTaskRegistry,
    @Inject(StepCommitter) private readonly committer: StepCommitter,
    @Inject(CrashPoints) private readonly crashPoints: CrashPoints,
    @Inject(SettingsRepository)
    private readonly settingsRows: SettingsRepository,
  ) {
    this.logger = logger.child({ worker: 'dispatcher' });
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.shutdownSignal = deferred();
    this.schedule(0);
  }

  /**
   * Stops claiming and signals `shutdown` to the steps in flight. A step that returns within
   * `RUNTIME_SHUTDOWN_GRACE_MS` is committed; the others go back to `queued` without counting a
   * loss. Resolves when every step is written, then stops listening; the pool is closed after it.
   */
  async shutdown(): Promise<void> {
    this.started = false;
    this.cancelTick?.();
    this.cancelTick = undefined;
    await this.tickInFlight;
    this.shutdownSignal.resolve();
    await this.running.abortAll('shutdown');
    await Promise.all(this.steps);
    this.releaseListener?.();
    this.releaseListener = undefined;
  }

  /**
   * Hears each `runtime_tree` notification the process's one listener gets while it holds; returns the unsubscribe. A missed notification is not repeated.
   */
  subscribeTree(subscriber: (payload: string) => void): () => void {
    this.treeSubscribers.add(subscriber);
    return () => this.treeSubscribers.delete(subscriber);
  }

  /** Runs a tick soon: a hint (NOTIFY, a freed slot), never the guarantee — that is the poll. */
  private wake(): void {
    if (!this.started) return;
    if (this.tickInFlight) this.tickRequested = true;
    else this.schedule(0);
  }

  private schedule(delayMs: number): void {
    this.cancelTick?.();
    this.cancelTick = this.clock.setTimer(delayMs, () => {
      this.cancelTick = undefined;
      this.tickInFlight = this.tick().finally(() => {
        this.tickInFlight = undefined;
      });
    });
  }

  private async tick(): Promise<void> {
    const { config, logger } = this;
    let delay = config.pollMs;
    try {
      await this.listen();
      await this.claimFreeSlots();
      this.loopFailures = 0;
    } catch (error) {
      this.loopFailures += 1;
      delay = backoffDelay(config.pollMs, this.loopFailures);
      logger.error('dispatcher tick failed', { error, retryInMs: delay });
    }
    if (!this.started) return;
    if (this.tickRequested && this.loopFailures === 0) delay = 0;
    this.tickRequested = false;
    this.schedule(delay);
  }

  private async claimFreeSlots(): Promise<void> {
    while (this.started && this.busySlots < this.config.concurrency) {
      this.busySlots += 1;
      let claimed: ClaimedTask | undefined;
      try {
        claimed = await this.claimNext();
      } finally {
        if (!claimed) this.busySlots -= 1;
      }
      if (!claimed) return;
      const freeSlot = this.slotFreer();
      this.track(this.runStep(claimed, freeSlot), freeSlot);
    }
  }

  private track(step: Promise<void>, freeSlot: () => void): void {
    this.steps.add(step);
    void step.finally(() => {
      this.steps.delete(step);
      freeSlot();
    });
  }

  /** Frees one taken slot and ticks, once: at the step's end or earlier through `yieldSlot`. */
  private slotFreer(): () => void {
    let freed = false;
    return () => {
      if (freed) return;
      freed = true;
      this.busySlots -= 1;
      this.wake();
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Claim
  // ---------------------------------------------------------------------------------------------

  /**
   * Claims the oldest ready task in one transaction: `running`, `attempt + 1`,
   * and the pending messages. An agent whose owner already runs as many agents as the limit, read in this
   * transaction, is skipped (turn-context KD-7); one process claims one step at a time (ADR-0023), so the count
   * holds until the commit. The step is entered among the running ones
   * before the claim commits, so the recovery sweeper never takes a step of this process for a
   * lost one.
   */
  private async claimNext(): Promise<ClaimedTask | undefined> {
    const {
      db,
      handlers,
      tasks,
      taskRows,
      inbox,
      running,
      crashPoints,
      settingsRows,
      logger,
    } = this;
    const types = handlers.types();
    if (types.length === 0) return undefined;
    const entered: { handle?: RunningStepHandle } = {};
    try {
      const claimed = await withTxRetry(
        { db, logger, operation: 'step.claim' },
        async () => {
          // A repeat after a deadlock: the rolled-back claim runs no step.
          entered.handle?.release();
          entered.handle = undefined;
          const perOwner = await readRunningLimit(settingsRows);
          const taskId = await taskRows.findReady(types, perOwner);
          if (!taskId) {
            // Nothing ready, or every queued task's owner fills the limit (turn-context KD-7).
            if (perOwner > 0) logger.debug('claim found no task', { perOwner });
            return undefined;
          }
          // The guard re-checks `queued`.
          const task = await tasks.transition(
            { taskId, from: [queued] },
            { kind: 'claim' },
          );
          if (!task) return undefined;
          const handle = running.register(task);
          entered.handle = handle;
          const messages = await inbox.loadPending(taskId);
          return { task, messages, handle };
        },
      );
      if (claimed) crashPoints.hit('step.after-claim');
      return claimed;
    } catch (error) {
      // The claim rolled back: no step runs.
      entered.handle?.release();
      throw error;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Step
  // ---------------------------------------------------------------------------------------------

  /** Runs the claimed step to its write; never rejects. */
  private async runStep(
    claimed: ClaimedTask,
    freeSlot: () => void,
  ): Promise<void> {
    const { task, messages, handle } = claimed;
    const step = new TaskStepContext(
      {
        db: this.db,
        tasks: this.tasks,
        inbox: this.inbox,
        crashPoints: this.crashPoints,
        logger: this.logger,
      },
      {
        task,
        messages,
        signal: handle.signal,
        deadline: this.clock.now().getTime() + this.config.stepMs,
        freeSlot,
      },
    );
    const startedAt = Date.now();
    step.logger.info('step started', {
      messageIds: step.messageIds,
      recoveries: task.recoveries,
      resumedAfterLoss: step.resumedAfterLoss,
    });
    try {
      const execution = await this.execute(step, handle);
      await this.settle(step, execution, startedAt);
    } catch (error) {
      step.logger.error('step write failed; left to the recovery sweeper', {
        durationMs: Date.now() - startedAt,
        error,
      });
    } finally {
      handle.release();
    }
  }

  /**
   * The handler's step raced against the step limit and the shutdown. An interrupt or a stop only
   * aborts the signal: the handler is expected to end the step, and its result is fenced. On
   * shutdown the handler gets up to `RUNTIME_SHUTDOWN_GRACE_MS` to return.
   */
  private async execute(
    step: TaskStepContext,
    handle: RunningStepHandle,
  ): Promise<Execution> {
    const { handlers, clock, config } = this;
    const run: Promise<HandlerEnd> = Promise.resolve()
      .then(() => {
        const handler = handlers.get(step.type);
        if (!handler)
          throw new Error(
            `No handler is registered for task type "${step.type}"`,
          );
        return handler.step(step);
      })
      .then(
        (result): HandlerEnd => ({ kind: 'returned', result }),
        (error: unknown): HandlerEnd => ({ kind: 'threw', error }),
      );

    let cancelLimit: CancelTimer | undefined;
    const timedOut = new Promise<Execution>((resolve) => {
      cancelLimit = clock.setTimer(config.stepMs, () => {
        handle.abort('step_timeout');
        resolve({ kind: 'timed_out' });
      });
    });
    const shutdown = this.shutdownSignal.promise.then(
      () => 'shutdown' as const,
    );
    try {
      const first = await Promise.race([run, timedOut, shutdown]);
      if (first !== 'shutdown') return first;
      handle.abort('shutdown');
      return await this.withinGrace(run);
    } finally {
      cancelLimit?.();
    }
  }

  /** The handler's end within `RUNTIME_SHUTDOWN_GRACE_MS`, else `shut_down`. */
  private async withinGrace(run: Promise<HandlerEnd>): Promise<Execution> {
    let cancel: CancelTimer | undefined;
    const grace = new Promise<Execution>((resolve) => {
      cancel = this.clock.setTimer(this.config.shutdownGraceMs, () =>
        resolve({ kind: 'shut_down' }),
      );
    });
    try {
      const end = await Promise.race([run, grace]);
      // An exception after the shutdown signal is the handler giving up the step, not a failure.
      return end.kind === 'threw' ? { kind: 'shut_down' } : end;
    } finally {
      cancel?.();
    }
  }

  /** Writes how the step ended. */
  private async settle(
    step: TaskStepContext,
    execution: Execution,
    startedAt: number,
  ): Promise<void> {
    switch (execution.kind) {
      case 'returned':
        await this.committer.commit(step, execution.result);
        return;
      case 'threw':
        if (step.signal.aborted) {
          // The step was cut off (interrupt, stop): its attempt is no longer current.
          step.logger.warn('step ended by its signal; nothing written', {
            signal: step.signal.reason,
            durationMs: Date.now() - startedAt,
            error: execution.error,
          });
          return;
        }
        await this.committer.fail(
          step,
          FAILURE.handler_error,
          execution.error,
          startedAt,
        );
        return;
      case 'timed_out':
        await this.committer.fail(
          step,
          FAILURE.step_timeout,
          new Error(`The step ran past ${this.config.stepMs} ms`),
          startedAt,
        );
        return;
      case 'shut_down':
        await this.requeue(step, startedAt);
        return;
    }
  }

  /** Shutdown: the task goes back to `queued` without counting a loss (`recoveries = 0`); `attempt + 1`. */
  private async requeue(
    step: TaskStepContext,
    startedAt: number,
  ): Promise<void> {
    const { db, tasks } = this;
    const row = await withTxRetry(
      {
        db,
        logger: step.logger,
        operation: 'step.requeue',
        taskId: step.taskId,
      },
      () =>
        tasks.transition(
          { taskId: step.taskId, from: [running], attempt: step.attempt },
          {
            kind: 'set',
            status: queued,
            fields: { recoveries: 0 },
            fence: true,
          },
        ),
    );
    const durationMs = Date.now() - startedAt;
    if (!row) {
      step.logger.warn(
        'shutdown requeue rejected: the attempt is no longer current',
        {
          durationMs,
          outcome: 'rejected',
        },
      );
      return;
    }
    step.logger.warn('step requeued on shutdown', {
      from: running,
      to: row.status,
      cause: 'shutdown',
      durationMs,
      outcome: 'queued',
    });
  }

  // ---------------------------------------------------------------------------------------------
  // LISTEN
  // ---------------------------------------------------------------------------------------------

  /**
   * Holds one pooled connection on `LISTEN runtime_tree`; any notification ticks. A failure only
   * logs: the poll goes on.
   */
  private async listen(): Promise<void> {
    const { connection, logger } = this;
    if (this.releaseListener || !this.started) return;
    try {
      this.releaseListener = await listenChannel(
        connection.pool,
        [RUNTIME_TREE_CHANNEL],
        {
          onPayload: (payload) => {
            this.wake();
            for (const subscriber of this.treeSubscribers) subscriber(payload);
          },
          onLost: (error) => {
            this.releaseListener = undefined;
            logger.warn('listen connection lost, polling until it is back', {
              error,
            });
          },
        },
      );
    } catch (error) {
      logger.warn('listen failed, polling only', { error });
    }
  }
}
