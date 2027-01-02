import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';

import {
  TaskStatusSchema,
  WaitReasonSchema,
  type RuntimeTreeSignal,
  type TaskStatus,
} from '@overture-os/contracts';
import {
  RuntimeTasksRepository,
  type NewRuntimeTaskRow,
  type RuntimeTaskRow,
  type RuntimeTaskRowGuard,
  type RuntimeTaskWrite,
} from '@overture-os/db';

import { RuntimeError } from '../errors';
import { QUESTION_TASK_TYPE, type Question } from '../steps/step-contract';

import {
  assertAllowed,
  isFinished,
  type TaskChange,
} from './guarded-transition';

const { queued, running, waiting } = TaskStatusSchema.enum;

/**
 * The `LISTEN` channel of the runtime: a notification `{rootId, taskId, status?}` (`RuntimeTreeSignal`)
 * for each task whose row or queue a committed transaction wrote; `status` only when the write changed
 * it. The dispatcher's loop wakes on any of them; the API's live hub derives the change kinds from it.
 */
export const RUNTIME_TREE_CHANNEL = 'runtime_tree';

/** A new status: no wait reason, `finished_at` only when finished. */
const leaveStatus = (status: TaskStatus): RuntimeTaskWrite => ({
  status,
  finishedNow: isFinished(status),
});

function changeColumns(change: TaskChange): RuntimeTaskWrite {
  switch (change.kind) {
    case 'claim':
      return { status: running, nextAttempt: true };
    case 'wait':
      return {
        ...change.fields,
        ...leaveStatus(waiting),
        waitReason: change.reason,
        nextAttempt: change.fence,
      };
    case 'set':
      return {
        ...change.fields,
        ...(change.status !== undefined && leaveStatus(change.status)),
        nextAttempt: change.fence,
      };
  }
}

/**
 * The writes of a task row: the rules of the state diagram over the queries of
 * `RuntimeTasksRepository`. Reads go to the repository directly.
 */
@Injectable()
export class Tasks {
  constructor(
    @Inject(RuntimeTasksRepository)
    private readonly rows: RuntimeTasksRepository,
  ) {}

  /**
   * Inserts a task in `queued` (or `waiting` for messages) and signals its tree. An id already taken is `TASK_EXISTS`; an
   * exclusive key held by an unfinished task of the type is `null`. Neither leaves a failed
   * statement behind: the open transaction goes on.
   */
  insert(
    task: NewRuntimeTaskRow & { exclusiveKey?: null },
  ): Promise<RuntimeTaskRow>;
  insert(task: NewRuntimeTaskRow): Promise<RuntimeTaskRow | null>;
  async insert(task: NewRuntimeTaskRow): Promise<RuntimeTaskRow | null> {
    const row = await this.rows.insert(task);
    if (row === undefined) {
      if (
        task.exclusiveKey == null ||
        (await this.rows.find(task.taskId)) !== undefined
      ) {
        throw new RuntimeError('TASK_EXISTS', `Task ${task.taskId} exists`);
      }

      return null;
    }

    // Created in `queued` or `waiting`: the signal carries no status.
    await this.signal(row);
    return row;
  }

  /**
   * Inserts a question to a human as a child of `asker`, `waiting` for its answer; no handler ever claims it.
   * `awaitedStep` — the step number the asking commit writes to the asker (a step commit's `ask`); `null` for a
   * question asked in the
   * middle of a step or outside one, whose end tells the asker nothing (step-handler.md). `questionId` — the id its
   * caller already gave it.
   */
  async insertQuestion(
    asker: RuntimeTaskRow,
    question: Question,
    awaitedStep: number | null,
    questionId: string = randomUUID(),
  ): Promise<RuntimeTaskRow> {
    const inserted = await this.insert({
      taskId: questionId,
      type: QUESTION_TASK_TYPE,
      ownerId: asker.ownerId,
      parentId: asker.taskId,
      rootId: asker.rootId,
      depth: asker.depth + 1,
      input: question,
      awaitedStep,
    });

    const row = await this.transition(
      { taskId: inserted.taskId, from: [queued], attempt: inserted.attempt },
      { kind: 'wait', reason: WaitReasonSchema.enum.human },
    );

    if (!row) {
      throw new Error(
        `Write of new question ${inserted.taskId} matched no row`,
      );
    }

    return row;
  }

  /**
   * The task's signal on {@link RUNTIME_TREE_CHANNEL}, sent when the open transaction commits;
   * `status` only from a write of the status.
   */
  signal(
    task: Pick<RuntimeTaskRow, 'rootId' | 'taskId'>,
    status?: TaskStatus,
  ): Promise<void> {
    const signal: RuntimeTreeSignal = {
      rootId: task.rootId,
      taskId: task.taskId,
      ...(status === undefined ? {} : { status }),
    };

    return this.rows.notify(RUNTIME_TREE_CHANNEL, signal);
  }

  /**
   * The only change of a task row besides {@link insert} and the deletion mark: one UPDATE guarded
   * by the allowed source statuses and, when given, by the attempt (fencing) and the wait
   * reason. Returns the updated row, or `undefined` when the guard matched nothing — the write is
   * fenced and dropped. A written change of status signals the tree.
   */
  async transition(
    guard: RuntimeTaskRowGuard,
    change: TaskChange,
  ): Promise<RuntimeTaskRow | undefined> {
    assertAllowed(guard, change);
    const write = changeColumns(change);
    const row = await this.rows.updateGuarded(guard, write);
    if (row !== undefined && write.status !== undefined) {
      await this.signal(row, write.status);
    }

    return row;
  }

  /**
   * The first statement of a transaction that goes on to write the task: one UPDATE that changes
   * only `updated_at`, guarded as {@link transition}. Returns the row as it is now, or `undefined`
   * when the guard matches nothing. Postgres makes every other writer of the row wait for this
   * transaction, so the returned row stays current until it ends and the guarded writes after it
   * match; a writer that waited sees the row this transaction left.
   */
  hold(guard: RuntimeTaskRowGuard): Promise<RuntimeTaskRow | undefined> {
    return this.rows.updateGuarded(guard, {});
  }
}
