import { randomUUID } from 'node:crypto';
import type { Logger } from '@overture-os/common';
import {
  type RuntimeFailureReason,
  RuntimeFailureReasonSchema,
  TaskStatusSchema,
  WaitReasonSchema,
} from '@overture-os/contracts';
import {
  Db,
  RuntimeTasksRepository,
  type RuntimeTaskRow,
} from '@overture-os/db';
import { Inject, Injectable } from '@nestjs/common';
import { CrashPoints } from '../crash-points';
import { RuntimeError } from '../errors';
import {
  failureMessage,
  type TaskFailure,
  type TaskValues,
} from '../tasks/guarded-transition';
import {
  type EndedTask,
  endTask,
  taskEndLog,
  type TaskEndDeps,
  type TaskEndRecord,
  writeHeld,
} from '../tasks/task-end';
import {
  AWAITED_CHILDREN_MAX,
  type ChildTask,
  type EnqueueMessage,
  type EnqueuedMessage,
  type Question,
  type StepEffects,
  type StepResult,
} from './step-contract';
import { HandlerRegistry } from './handler.registry';
import {
  Inbox,
  jsonByteLength,
  payloadTooLarge,
  reservedKindProblem,
} from '../messaging/inbox';
import type { RuntimeConfig } from '../runtime-config';
import { RUNTIME_CONFIG, RUNTIME_LOGGER } from '../runtime.tokens';
import { TaskEndHooks } from '../tasks/task-end-hooks';
import { Tasks } from '../tasks/tasks';
import {
  inSavepoint,
  mustRetryTransaction,
  withTxRetry,
} from '../tasks/transaction-retry';
import type { TaskStepContext } from './step-context';

const { queued, running, completed, failed } = TaskStatusSchema.enum;
const { messages, children: childrenReason } = WaitReasonSchema.enum;
const FAILURE = RuntimeFailureReasonSchema.enum;

/**
 * Retries of a commit transaction after a passing error ({@link mustRetryTransaction}); then the step
 * is left to the recovery sweeper (Flow 1).
 */
const COMMIT_RETRIES = 3;

/** Services of the step's commit. */
interface StepCommitDeps extends TaskEndDeps {
  handlers: HandlerRegistry;
  crashPoints: CrashPoints;
  /** `INBOX_PAYLOAD_MAX_BYTES`: bound of a message payload, a `result` and a failure. */
  inboxPayloadMaxBytes: number;
}

/**
 * How the commit of a step ended: `committed`; `rejected` — the attempt is not current, nothing
 * written; `failed` — the result broke a rule or its commit threw, nothing of it written, the task
 * `failed` with `invalid_step_result` or `handler_error`; `abandoned` — the database was unavailable
 * on every retry, the step is left to the recovery sweeper.
 */
export type StepCommitOutcome =
  'committed' | 'rejected' | 'failed' | 'abandoned';

/** What `StepCommitter.commit` answers. */
export interface StepCommit {
  readonly outcome: StepCommitOutcome;
  /**
   * Descendants the end of a failed task stopped (`committed` with `fail`, or `failed`); the
   * caller cuts their steps off after the commit.
   */
  readonly stopped: readonly RuntimeTaskRow[];
}

const notCommitted = (
  outcome: Exclude<StepCommitOutcome, 'committed'>,
  stopped: readonly RuntimeTaskRow[] = [],
): StepCommit => ({ outcome, stopped });

/** A step result that breaks a rule of the runtime; the commit rolls back. */
class InvalidStepResultError extends Error {
  override readonly name = 'InvalidStepResultError';
}

/**
 * What a step's `commit` left besides its writes: a broken rule, the children it created. One per run of the commit transaction: a retry or a rollback drops it, and
 * a rolled-back `effects.savepoint` drops what it added.
 */
interface EffectsState {
  problem: string | undefined;
  /** Children the commit created, for the log after it. */
  children: RuntimeTaskRow[];
  /** Messages the commit sent, for the log after it. */
  sent: SentMessage[];
  /** The question the commit asked, with what it asked; at most one. */
  question: AskedQuestion | undefined;
}

/** A question a step's commit asked, as its log record names it. */
interface AskedQuestion {
  questionId: string;
  kind: string;
}

/** A message a step's commit sent, as its log record names it. */
interface SentMessage {
  messageId: string;
  kind: string;
  recipientId: string;
  revive: boolean;
  recipientStatus: string;
}

/** What one run of the commit transaction wrote. */
interface CommittedStep {
  row: RuntimeTaskRow;
  stopped: readonly RuntimeTaskRow[];
  /** The ends the commit wrote: the task's own, then the descendants its failure stopped. */
  ends: readonly TaskEndRecord[];
  children: readonly RuntimeTaskRow[];
  sent: readonly SentMessage[];
  question: AskedQuestion | undefined;
}

/** The attempt is no longer current when the commit takes the task row. */
const REJECTED = Symbol('rejected');

const OUTCOMES = new Set(['continue', 'wait', 'complete', 'fail']);

/** The outcome a handler returned, read defensively: the result comes from upper-layer code. */
const outcomeOf = (result: unknown): unknown =>
  (result as { outcome?: unknown } | null | undefined)?.outcome;

/**
 * The fields of the «step committed» record, logged after the commit: what the transaction wrote.
 */
function stepCommittedFields(
  step: TaskStepContext,
  result: StepResult,
  committed: CommittedStep,
  durationMs: number,
): Record<string, unknown> {
  const { row, question } = committed;
  return {
    outcome: result.outcome,
    from: running,
    to: row.status,
    waitReason: row.waitReason,
    deliveredMessages: step.messages.map(({ messageId, kind }) => ({
      messageId,
      kind,
    })),
    ...(committed.children.length > 0 && {
      childIds: committed.children.map((child) => child.taskId),
    }),
    ...(committed.sent.length > 0 && { sentMessages: committed.sent }),
    ...(question !== undefined && { questionId: question.questionId }),
    ...(committed.stopped.length > 0 && {
      stoppedIds: committed.stopped.map((task) => task.taskId),
    }),
    durationMs,
  };
}

/** Commits a step's result: the one transaction that fixes a step entirely (KD-2, Flow 1). */
@Injectable()
export class StepCommitter {
  private readonly deps: StepCommitDeps;

  constructor(
    @Inject(Db) db: Db,
    @Inject(Tasks) tasks: Tasks,
    @Inject(RuntimeTasksRepository) taskRows: RuntimeTasksRepository,
    @Inject(Inbox) inbox: Inbox,
    @Inject(TaskEndHooks) endHooks: TaskEndHooks,
    @Inject(HandlerRegistry) handlers: HandlerRegistry,
    @Inject(CrashPoints) crashPoints: CrashPoints,
    @Inject(RUNTIME_LOGGER) logger: Logger,
    @Inject(RUNTIME_CONFIG) config: RuntimeConfig,
  ) {
    this.deps = {
      db,
      tasks,
      taskRows,
      inbox,
      endHooks,
      logger,
      handlers,
      crashPoints,
      inboxPayloadMaxBytes: config.inboxPayloadMaxBytes,
    };
  }

  async commit(step: TaskStepContext, result: StepResult): Promise<StepCommit> {
    const { crashPoints } = this.deps;
    const logger = step.logger;
    crashPoints.hit('step.before-commit');
    for (let attempt = 0; attempt <= COMMIT_RETRIES; attempt += 1) {
      const startedAt = Date.now();
      try {
        const outcome = await this.commitOnce(step, result);
        const durationMs = Date.now() - startedAt;
        if (outcome === REJECTED) {
          logger.warn(
            'step result rejected: the attempt is no longer current',
            {
              outcome: outcomeOf(result),
              durationMs,
            },
          );
          return notCommitted('rejected');
        }
        crashPoints.hit('step.after-commit');
        // After the commit: one record per child created, one for the question asked, the step, one per task ended.
        for (const child of outcome.children) {
          logger.info('child task created in step', {
            childId: child.taskId,
            childType: child.type,
            depth: child.depth,
            awaitedStep: child.awaitedStep,
          });
        }
        if (outcome.question !== undefined) {
          logger.info('question asked', {
            questionId: outcome.question.questionId,
            kind: outcome.question.kind,
            askerId: step.taskId,
          });
        }
        logger.info(
          'step committed',
          stepCommittedFields(step, result, outcome, durationMs),
        );
        for (const record of outcome.ends.map(taskEndLog))
          logger[record.level]('task ended', record.fields);
        return {
          outcome: 'committed',
          stopped: outcome.stopped,
        };
      } catch (error) {
        const invalid =
          error instanceof InvalidStepResultError ||
          error instanceof RuntimeError;
        if (invalid || !mustRetryTransaction(error)) {
          return this.failCommit(
            step,
            invalid ? FAILURE.invalid_step_result : FAILURE.handler_error,
            error,
            Date.now() - startedAt,
          );
        }
        logger.warn('step commit transaction failed', {
          outcome: outcomeOf(result),
          commitTry: attempt + 1,
          durationMs: Date.now() - startedAt,
          error,
        });
      }
    }
    logger.error('step commit abandoned to the recovery sweeper', {
      outcome: outcomeOf(result),
      retries: COMMIT_RETRIES,
    });
    return notCommitted('abandoned');
  }

  private commitOnce(
    step: TaskStepContext,
    result: StepResult,
  ): Promise<CommittedStep | typeof REJECTED> {
    const { db, tasks, inbox, crashPoints } = this.deps;
    return db.transaction(async () => {
      // The step's first write is of its own row: a stop, an interrupt or a message of this task
      // comes entirely before this commit or entirely after it.
      const task = await tasks.hold({
        taskId: step.taskId,
        from: [running],
        attempt: step.attempt,
      });
      if (!task) return REJECTED;
      this.checkOutcome(result);

      // Collected by this run of the transaction only: a retry starts from none.
      const effects = this.effects(task, result.outcome);
      if (result.commit) {
        await result.commit(effects.api);
        if (effects.state.problem !== undefined) {
          throw new InvalidStepResultError(effects.state.problem);
        }
      }
      const { children, sent, question } = effects.state;
      const written: Omit<CommittedStep, 'row'> = {
        children,
        sent,
        question,
        stopped: [],
        ends: [],
      };
      crashPoints.hit('step.inside-commit');
      await inbox.markDelivered(task, step.messages);

      const stepFields: TaskValues = {
        stepNo: task.stepNo + 1,
        recoveries: 0,
      };

      if (result.outcome === 'complete' || result.outcome === 'fail') {
        // The step counters go with the final status.
        const ended = await endTask(this.deps, task, {
          status: result.outcome === 'complete' ? completed : failed,
          result: result.outcome === 'complete' ? result.result : undefined,
          failure:
            result.outcome === 'fail'
              ? { reason: result.reason, message: result.message }
              : undefined,
          fields: stepFields,
          cause: 'step',
        });
        return {
          ...written,
          row: ended.row,
          stopped: ended.stopped,
          ends: ended.ends,
        };
      }

      if (
        result.outcome === 'wait' &&
        (question !== undefined ||
          children.some((child) => child.awaitedStep !== null))
      ) {
        // The wake-up rule decides which `child_finished` wakes the task — of an
        // awaited child or of the question; messages pending now or arriving meanwhile come with
        // the wake-up to the next step.
        const row = await writeHeld(tasks, task, {
          kind: 'wait',
          reason: childrenReason,
          fields: stepFields,
        });
        return { ...written, row };
      }

      const pending = await inbox.loadPending(task.taskId);
      const waits = result.outcome === 'wait' && pending.length === 0;
      const row = await writeHeld(
        tasks,
        task,
        waits
          ? { kind: 'wait', reason: messages, fields: stepFields }
          : { kind: 'set', status: queued, fields: stepFields },
      );
      return { ...written, row };
    });
  }

  /** The checks of the result itself; a broken one rolls the commit back. */
  private checkOutcome(result: StepResult): void {
    const outcome = outcomeOf(result);
    if (typeof outcome !== 'string' || !OUTCOMES.has(outcome)) {
      throw new InvalidStepResultError('the step returned no known outcome');
    }
    const max = this.deps.inboxPayloadMaxBytes;
    switch (result.outcome) {
      case 'complete': {
        const bytes = jsonByteLength(result.result ?? null);
        if (bytes > max) {
          throw new InvalidStepResultError(
            `result is ${bytes} bytes, over ${max}`,
          );
        }
        return;
      }
      case 'fail': {
        if (
          typeof result.reason !== 'string' ||
          typeof result.message !== 'string'
        ) {
          throw new InvalidStepResultError(
            'fail needs a string reason and message',
          );
        }
        const bytes = jsonByteLength({
          reason: result.reason,
          message: result.message,
        });
        if (bytes > max) {
          throw new InvalidStepResultError(
            `failure is ${bytes} bytes, over ${max}`,
          );
        }
        return;
      }
      default:
        return;
    }
  }

  /**
   * The runtime writes a step's `commit` may add. A broken rule is remembered and thrown, so the
   * result is invalid even when the handler catches the error.
   */
  private effects(
    task: RuntimeTaskRow,
    outcome: StepResult['outcome'],
  ): { api: StepEffects; state: EffectsState } {
    const { db, handlers, tasks, inbox, inboxPayloadMaxBytes } = this.deps;
    const state: EffectsState = {
      problem: undefined,
      children: [],
      sent: [],
      question: undefined,
    };
    /** Set before the first write of `ask`, so a second call in parallel is refused too. */
    let asked = false;
    const invalid = (problem: string): never => {
      state.problem ??= problem;
      throw new InvalidStepResultError(problem);
    };
    /** Awaited children this commit created. */
    let awaitedCount = 0;
    /** The child's input as its handler parsed it. */
    const checkChild = ({ type, input }: ChildTask): ChildTask => {
      const handler = handlers.get(type);
      if (!handler) return invalid(`unknown child task type "${type}"`);
      const parsed = handler.inputSchema.safeParse(input);
      if (!parsed.success) {
        const [issue] = parsed.error.issues;
        return invalid(
          `input of child type "${type}" rejected at ${issue.path.join('.')}: ${issue.message}`,
        );
      }
      return { type, input: parsed.data };
    };
    /** KD-2: an awaited child only with `wait`, at most {@link AWAITED_CHILDREN_MAX} per commit. */
    const checkAwaited = (child: ChildTask): boolean => {
      if (child.awaited !== true) return false;
      if (outcome !== 'wait')
        return invalid(
          `an awaited child needs the outcome wait, not ${outcome}`,
        );
      if (awaitedCount >= AWAITED_CHILDREN_MAX) {
        return invalid(
          `a commit creates at most ${AWAITED_CHILDREN_MAX} awaited children`,
        );
      }
      awaitedCount += 1;
      return true;
    };
    const insertChild = async (child: ChildTask): Promise<string> => {
      const awaited = checkAwaited(child);
      const { type, input } = checkChild(child);
      const row = await tasks.insert({
        taskId: randomUUID(),
        type,
        ownerId: task.ownerId,
        parentId: task.taskId,
        rootId: task.rootId,
        depth: task.depth + 1,
        input,
        // The `step_no` this commit writes to the parent.
        awaitedStep: awaited ? task.stepNo + 1 : null,
      });
      state.children.push(row);
      return row.taskId;
    };
    /** Only with `wait` or `continue`, one per commit, the payload within `INBOX_PAYLOAD_MAX_BYTES`. */
    const checkQuestion = (question: Question): Question => {
      if (outcome !== 'wait' && outcome !== 'continue')
        return invalid(
          `a question needs the outcome wait or continue, not ${outcome}`,
        );
      if (asked) return invalid('a commit asks at most one question');
      const kind = (question as Partial<Question> | null | undefined)?.kind;
      if (typeof kind !== 'string' || kind.length === 0)
        return invalid('a question needs a non-empty string kind');
      const payload = question.payload ?? null;
      const bytes = jsonByteLength(payload);
      if (bytes > inboxPayloadMaxBytes) {
        return invalid(
          `question payload is ${bytes} bytes, over ${inboxPayloadMaxBytes}`,
        );
      }
      return { kind, payload };
    };
    const insertQuestion = async (question: Question): Promise<string> => {
      const input = checkQuestion(question);
      asked = true;
      // The `step_no` this commit writes to the parent; with `continue` the parent is queued, not held.
      const row = await tasks.insertQuestion(task, input, task.stepNo + 1);
      state.question = { questionId: row.taskId, kind: input.kind };
      return row.taskId;
    };
    const api: StepEffects = {
      spawn: (child) => insertChild(child),
      ask: (question) => insertQuestion(question),
      enqueue: async (message: EnqueueMessage): Promise<EnqueuedMessage> => {
        const reserved = reservedKindProblem(message.kind);
        if (reserved !== undefined) return invalid(reserved);
        const tooLarge = payloadTooLarge(message.payload, inboxPayloadMaxBytes);
        if (tooLarge) {
          state.problem ??= tooLarge.message;
          throw tooLarge;
        }
        const inserted = await inbox.insertMessage({
          recipientId: message.recipientId,
          ownerId: task.ownerId,
          kind: message.kind,
          payload: message.payload,
          revive: message.revive ?? false,
          wakesAwaiting: message.wakesAwaiting ?? false,
        });
        state.sent.push({
          messageId: inserted.messageId,
          kind: message.kind,
          recipientId: message.recipientId,
          revive: message.revive ?? false,
          recipientStatus: inserted.recipient.status,
        });
        return { messageId: inserted.messageId, seq: inserted.seq };
      },
      savepoint: async (fn) => {
        // What the effects collected before the savepoint; its rollback drops the rest with the rows.
        const before = {
          children: state.children.length,
          sent: state.sent.length,
          question: state.question,
          asked,
          awaitedCount,
        };
        const outcome = await inSavepoint(db, fn);
        if (outcome.ok) return outcome;
        state.children.length = before.children;
        state.sent.length = before.sent;
        state.question = before.question;
        asked = before.asked;
        awaitedCount = before.awaitedCount;
        return outcome;
      },
    };
    return { api, state };
  }

  /**
   * The commit cannot succeed on a repeat: its transaction is rolled back, and a separate guarded
   * transaction fails the task with `reason` if the attempt is still current.
   */
  private async failCommit(
    step: TaskStepContext,
    reason: Extract<
      RuntimeFailureReason,
      'invalid_step_result' | 'handler_error'
    >,
    error: unknown,
    durationMs: number,
  ): Promise<StepCommit> {
    const logger: Logger = step.logger;
    const failure: TaskFailure = { reason, message: failureMessage(error) };
    let ended: EndedTask | undefined;
    try {
      ended = await withTxRetry(
        {
          db: this.deps.db,
          logger,
          operation: 'step.failCommit',
          taskId: step.taskId,
        },
        async () => {
          const task = await this.deps.tasks.hold({
            taskId: step.taskId,
            from: [running],
            attempt: step.attempt,
          });
          if (!task) return undefined;
          return endTask(this.deps, task, {
            status: failed,
            failure,
            fields: { recoveries: 0 },
            fence: true,
            delivers: step.messages,
            cause:
              reason === FAILURE.invalid_step_result
                ? 'invalid_result'
                : 'step',
          });
        },
      );
    } catch (failError) {
      logger.error(
        'failing the task of a failed step commit failed; left to the recovery sweeper',
        {
          reason,
          durationMs,
          error: failError,
          cause: error,
        },
      );
      return notCommitted('abandoned');
    }
    if (!ended) {
      logger.warn(
        'step commit failure rejected: the attempt is no longer current',
        {
          reason,
          durationMs,
          error,
        },
      );
      return notCommitted('rejected');
    }
    logger.error('step commit failed: task failed', {
      reason,
      durationMs,
      error,
      ...(ended.stopped.length > 0 && {
        stoppedIds: ended.stopped.map((task) => task.taskId),
      }),
    });
    for (const record of ended.ends.map(taskEndLog))
      logger[record.level]('task ended', record.fields);
    return notCommitted('failed', ended.stopped);
  }
}
