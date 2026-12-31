import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';

import {
  RuntimeFailureReasonSchema,
  TaskStatusSchema,
  WaitReasonSchema,
  type RuntimeFailureReason,
} from '@overture-os/contracts';
import { Db, type RuntimeTaskRow } from '@overture-os/db';

import { CrashPoints } from '../crash-points';
import { RuntimeError } from '../errors';
import {
  Inbox,
  jsonByteLength,
  payloadTooLarge,
  reservedKindProblem,
} from '../messaging/inbox';
import type { RuntimeConfig } from '../runtime-config';
import { RUNTIME_CONFIG } from '../runtime.tokens';
import { failureMessage, type TaskValues } from '../tasks/guarded-transition';
import {
  taskEndLog,
  writeHeld,
  type TaskEndCause,
  type TaskEndRecord,
} from '../tasks/task-end';
import { TaskEnder } from '../tasks/task-ender';
import { Tasks } from '../tasks/tasks';
import {
  inSavepoint,
  mustRetryTransaction,
  withTxRetry,
} from '../tasks/transaction-retry';

import { HandlerRegistry } from './handler.registry';
import type { TaskStepContext } from './step-context';
import {
  type ChildTask,
  type EnqueuedMessage,
  type EnqueueMessage,
  type Question,
  type StepEffects,
  type StepResult,
} from './step-contract';

const { queued, running, completed, failed } = TaskStatusSchema.enum;
const { messages, children: childrenReason } = WaitReasonSchema.enum;
const FAILURE = RuntimeFailureReasonSchema.enum;

/**
 * Retries of a commit transaction after a passing error ({@link mustRetryTransaction}); then the step
 * is left to the recovery sweeper.
 */
const COMMIT_RETRIES = 3;

/** The cause of the end that each failure of a step gives. */
const FAILURE_CAUSES = {
  invalid_step_result: 'invalid_result',
  handler_error: 'step',
  step_timeout: 'step_timeout',
} satisfies Partial<Record<RuntimeFailureReason, TaskEndCause>>;

/** A step result that breaks a rule of the runtime; the commit rolls back. */
class InvalidStepResultError extends Error {
  override readonly name = 'InvalidStepResultError';
}

/**
 * What a step's `commit` left besides its writes: a broken rule and what it created, for the log after it.
 * One per run of the commit transaction: a retry or a rollback drops it, and a rolled-back `effects.savepoint` drops what it added.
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

/** Ends a step: commits its result in the one transaction that fixes a step entirely, or fails its task. */
@Injectable()
export class StepCommitter {
  /** `INBOX_PAYLOAD_MAX_BYTES`: bound of a message payload, a `result` and a failure. */
  private readonly inboxPayloadMaxBytes: number;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(Tasks) private readonly tasks: Tasks,
    @Inject(Inbox) private readonly inbox: Inbox,
    @Inject(TaskEnder) private readonly ender: TaskEnder,
    @Inject(HandlerRegistry) private readonly handlers: HandlerRegistry,
    @Inject(CrashPoints) private readonly crashPoints: CrashPoints,
    @Inject(RUNTIME_CONFIG) config: RuntimeConfig,
  ) {
    this.inboxPayloadMaxBytes = config.inboxPayloadMaxBytes;
  }

  /**
   * Commits the step's result. A result that broke a rule, or a commit that threw, writes nothing and fails the
   * task ({@link fail}); a database unavailable on every retry leaves the step to the recovery sweeper.
   */
  async commit(step: TaskStepContext, result: StepResult): Promise<void> {
    const { crashPoints } = this;
    const { logger } = step;
    crashPoints.hit('step.before-commit');

    for (let attempt = 0; attempt <= COMMIT_RETRIES; attempt += 1) {
      const startedAt = Date.now();

      try {
        const outcome = await this.commitOnce(step, result);
        const durationMs = Date.now() - startedAt;
        if (outcome === REJECTED) {
          logger.warn(
            'step result rejected: the attempt is no longer current',
            { outcome: result.outcome, durationMs },
          );

          return;
        }

        crashPoints.hit('step.after-commit');
        this.ender.cutOff(outcome.stopped, 'stopped');

        // After the commit: one record for the children created, the question asked, the step, one per task ended.
        if (outcome.children.length > 0) {
          logger.info('child tasks created in step', {
            children: outcome.children.map(
              ({ taskId, type, depth, awaitedStep }) => ({
                taskId,
                type,
                depth,
                awaitedStep,
              }),
            ),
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

        for (const record of outcome.ends.map(taskEndLog)) {
          logger[record.level]('task ended', record.fields);
        }

        return;
      } catch (error) {
        const invalid =
          error instanceof InvalidStepResultError ||
          error instanceof RuntimeError;

        if (invalid || !mustRetryTransaction(error)) {
          return this.fail(
            step,
            invalid ? FAILURE.invalid_step_result : FAILURE.handler_error,
            error,
            startedAt,
          );
        }

        logger.warn('step commit transaction failed', {
          outcome: result.outcome,
          commitTry: attempt + 1,
          durationMs: Date.now() - startedAt,
          error,
        });
      }
    }

    logger.error('step commit abandoned to the recovery sweeper', {
      outcome: result.outcome,
      retries: COMMIT_RETRIES,
    });
  }

  private commitOnce(
    step: TaskStepContext,
    result: StepResult,
  ): Promise<CommittedStep | typeof REJECTED> {
    const { db, tasks, inbox, crashPoints } = this;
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
        const ended = await this.ender.end(task, {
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
    const max = this.inboxPayloadMaxBytes;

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
    const { db, handlers, tasks, inbox, inboxPayloadMaxBytes } = this;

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

    /** An awaited child only with `wait`. */
    const checkAwaited = (child: ChildTask): boolean => {
      if (child.awaited !== true) return false;
      if (outcome !== 'wait') {
        return invalid(
          `an awaited child needs the outcome wait, not ${outcome}`,
        );
      }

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
      if (outcome !== 'wait' && outcome !== 'continue') {
        return invalid(
          `a question needs the outcome wait or continue, not ${outcome}`,
        );
      }
      if (asked) return invalid('a commit asks at most one question');

      const payload = question.payload ?? null;
      const bytes = jsonByteLength(payload);
      if (bytes > inboxPayloadMaxBytes) {
        return invalid(
          `question payload is ${bytes} bytes, over ${inboxPayloadMaxBytes}`,
        );
      }

      return { kind: question.kind, payload };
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
          revivedInput: message.revivedInput,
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
        };

        const outcome = await inSavepoint(db, fn);
        if (outcome.ok) return outcome;

        state.children.length = before.children;
        state.sent.length = before.sent;
        state.question = before.question;
        asked = before.asked;
        return outcome;
      },
    };

    return { api, state };
  }

  /**
   * Fails the task of a step that threw, ran past its limit or could not be committed, if the attempt is still
   * current; `attempt + 1` fences a late result of the step. The messages the step was handed go with the end.
   */
  async fail(
    step: TaskStepContext,
    reason: keyof typeof FAILURE_CAUSES,
    error: unknown,
    startedAt: number,
  ): Promise<void> {
    const { logger } = step;

    const ended = await withTxRetry(
      { db: this.db, logger, operation: 'step.fail', taskId: step.taskId },
      async () => {
        const task = await this.tasks.hold({
          taskId: step.taskId,
          from: [running],
          attempt: step.attempt,
        });

        if (!task) return undefined;

        return this.ender.end(task, {
          status: failed,
          failure: { reason, message: failureMessage(error) },
          fields: { recoveries: 0 },
          fence: true,
          delivers: step.messages,
          cause: FAILURE_CAUSES[reason],
        });
      },
    ).catch((writeError: unknown) => {
      // The caller logs `writeError`; the step's own error is named only here.
      logger.error('step failure not written', { reason, error });
      throw writeError;
    });

    const fields = { reason, durationMs: Date.now() - startedAt, error };
    if (!ended) {
      logger.warn('step failure rejected: the attempt is no longer current', {
        ...fields,
        outcome: 'rejected',
      });

      return;
    }

    this.ender.cutOff(ended.stopped, 'stopped');

    logger.error('step failed: task failed', {
      ...fields,
      outcome: ended.row.status,
      ...(ended.stopped.length > 0 && {
        stoppedIds: ended.stopped.map((task) => task.taskId),
      }),
    });

    for (const record of ended.ends.map(taskEndLog)) {
      logger[record.level]('task ended', record.fields);
    }
  }
}
