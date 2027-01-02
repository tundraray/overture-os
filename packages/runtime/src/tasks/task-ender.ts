import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  CHILD_FINISHED_KIND,
  TaskEndStatusSchema,
  TaskStatusSchema,
  type ChildFinishedPayload,
} from '@overture-os/contracts';
import {
  Db,
  RuntimeTasksRepository,
  type RuntimeTaskRow,
} from '@overture-os/db';

import { Inbox, type InsertedMessage } from '../messaging/inbox';
import { RUNTIME_LOGGER } from '../runtime.tokens';
import {
  QUESTION_TASK_TYPE,
  type StepMessage,
  type StepSignalReason,
} from '../steps/step-contract';

import { UNFINISHED_STATUSES, type TaskFailure } from './guarded-transition';
import { RunningTaskRegistry } from './running-task.registry';
import {
  writeHeld,
  type EndedTask,
  type StoppedTree,
  type TaskEnd,
  type TaskEndCause,
  type TaskEndRecord,
} from './task-end';
import { TaskEndHooks, type TaskEndHookInput } from './task-end-hooks';
import { Tasks } from './tasks';
import { inSavepoint } from './transaction-retry';

const { queued, completed, failed, stopped } = TaskStatusSchema.enum;

/**
 * A question asked in the middle of its asker's step: the only question whose end is not sent to the asker.
 * The step that asked learns of it from the tree's signal.
 */
const isMidStepQuestion = (task: RuntimeTaskRow): boolean =>
  task.type === QUESTION_TASK_TYPE && task.awaitedStep === null;

/** Ends tasks: every end, a stop of a tree or of questions, and the cut-off of this process's steps after it. */
@Injectable()
export class TaskEnder {
  constructor(
    /** The savepoint of each end hook. */
    @Inject(Db) private readonly db: Db,
    @Inject(Tasks) private readonly tasks: Tasks,
    @Inject(RuntimeTasksRepository)
    private readonly taskRows: RuntimeTasksRepository,
    @Inject(Inbox) private readonly inbox: Inbox,
    @Inject(TaskEndHooks) private readonly endHooks: TaskEndHooks,
    @Inject(RunningTaskRegistry) private readonly running: RunningTaskRegistry,
    @Inject(RUNTIME_LOGGER) private readonly logger: Logger,
  ) {}

  /**
   * The one procedure "a task ends → its parent is told", in the caller's transaction: the final status; for a
   * `failed` task the stop of its unfinished descendants, top-down; the delivery of the failed step's messages
   * (`delivers`); every end hook, each in its own savepoint; one `child_finished` to the parent, which wakes it
   * by the wake-up rule, unless the end is `quiet`; and — when the task completed or failed while a message with `revive` arrived —
   * `queued` again. A stop never revives. `task` is a row the transaction holds ({@link writeHeld}). The caller
   * logs the returned ends after the commit (`taskEndLog`).
   */
  async end(task: RuntimeTaskRow, end: TaskEnd): Promise<EndedTask> {
    const ended = await writeHeld(this.tasks, task, {
      kind: 'set',
      status: end.status,
      fields: {
        ...end.fields,
        ...(end.status === completed && { result: end.result ?? null }),
        ...(end.failure !== undefined && { failure: end.failure }),
      },
      fence: end.fence,
    });

    const descendants: StoppedTree =
      end.status === failed
        ? await this.stopLevels(
            await this.taskRows.listChildren([ended.taskId]),
            'parent_failed',
          )
        : { stopped: [], ends: [] };

    const delivered = await this.inbox.markDelivered(ended, end.delivers ?? []);
    await this.runEndHooks(ended, delivered);

    const revives =
      end.status !== stopped &&
      (await this.inbox.hasPendingRevive(ended.taskId));

    // The child's own row is written above, before the notice takes the parent's row: a sibling's end
    // that takes the parent's row after this commit counts this child finished.
    const notice = end.quiet ? undefined : await this.notifyParent(ended);
    let row = ended;
    if (revives) {
      row = await writeHeld(this.tasks, ended, {
        kind: 'set',
        status: queued,
        fields: { result: null, failure: null },
      });
    }

    const record: TaskEndRecord = {
      row,
      from: task.status,
      status: end.status,
      cause: end.cause,
      failure: end.failure,
      noticeId: notice?.messageId,
      parentWoken: notice?.woken ?? false,
      revived: revives,
      stoppedIds: descendants.stopped.map((stoppedTask) => stoppedTask.taskId),
    };

    return {
      row,
      stopped: descendants.stopped,
      ends: [record, ...descendants.ends],
    };
  }

  /**
   * Stops `top` (unless finished) and every unfinished descendant, top-down, level by level, in the
   * caller's transaction; returns the stopped rows, `top` first. Each task is taken by a write of its
   * row as it is now (`Tasks.hold`) and ended; its children are read after that. A commit or a
   * creation that adds a child writes the parent's row too, so it came before the parent's stop, and
   * its child is read here, or it comes after and is refused. `why` is written on `top` only.
   */
  stopTree(top: RuntimeTaskRow, why?: TaskFailure): Promise<StoppedTree> {
    return this.stopLevels([top], 'stop', why);
  }

  /**
   * Stops the open questions of `asker` and nothing else of its tree, in the caller's transaction, which holds the
   * asker's row; returns their ends.
   */
  async stopQuestions(
    asker: RuntimeTaskRow,
  ): Promise<readonly TaskEndRecord[]> {
    const children = await this.taskRows.listChildren([asker.taskId]);

    const { ends } = await this.stopLevels(
      children.filter((child) => child.type === QUESTION_TASK_TYPE),
      'stop',
    );

    return ends;
  }

  /**
   * After the commit: cuts off this process's steps of the tasks whose attempt the transaction
   * raised.
   */
  cutOff(changed: readonly RuntimeTaskRow[], reason: StepSignalReason): void {
    for (const task of changed) {
      // Not awaited: the steps end when their handlers answer the signal.
      void this.running.abortTask(task.taskId, reason, task.attempt);
    }
  }

  /** {@link stopTree} from a first level of tasks down. */
  private async stopLevels(
    first: readonly RuntimeTaskRow[],
    cause: TaskEndCause,
    /** Why the tasks of the first level are stopped. */
    why?: TaskFailure,
  ): Promise<StoppedTree> {
    const stoppedTasks: RuntimeTaskRow[] = [];
    const ends: TaskEndRecord[] = [];

    for (
      let level = first;
      level.length > 0;
      level = await this.taskRows.listChildren(level.map((task) => task.taskId))
    ) {
      for (const { taskId } of level) {
        const task = await this.tasks.hold({
          taskId,
          from: UNFINISHED_STATUSES,
        });

        if (!task) continue;

        const ended = await this.end(task, {
          status: stopped,
          fields: { recoveries: 0 },
          fence: true,
          ...(level === first && why !== undefined && { failure: why }),
          cause,
        });

        stoppedTasks.push(ended.row);
        ends.push(...ended.ends);
      }
    }

    return { stopped: stoppedTasks, ends };
  }

  /**
   * Every end hook on the ended row, each in its own savepoint: a hook that throws rolls back
   * only its writes and is logged, and the end goes on; an error after which the transaction cannot
   * go on is thrown, so the whole end is repeated.
   */
  private async runEndHooks(
    ended: RuntimeTaskRow,
    delivered: readonly StepMessage[],
  ): Promise<void> {
    const input: TaskEndHookInput = {
      taskId: ended.taskId,
      rootId: ended.rootId,
      parentId: ended.parentId,
      ownerId: ended.ownerId,
      type: ended.type,
      status: TaskEndStatusSchema.parse(ended.status),
      failure: ended.failure as TaskFailure | null,
      delivered,
      // The write that ended the task set it.
      finishedAt: ended.finishedAt!,
    };

    for (const { name, hook } of this.endHooks.list()) {
      const startedAt = Date.now();
      const outcome = await inSavepoint(this.db, () => hook(input));
      if (outcome.ok) continue;

      this.logger.error('task end hook failed; its writes rolled back', {
        hook: name,
        taskId: ended.taskId,
        rootId: ended.rootId,
        ownerId: ended.ownerId,
        type: ended.type,
        status: input.status,
        durationMs: Date.now() - startedAt,
        error: outcome.error,
      });
    }
  }

  /**
   * The child's one end notice in the parent's inbox (message `child_finished`): never with
   * `revive`, so it does not wake a finished parent; the parent's wake-up rule reads the child's
   * type, `awaited_step` and status. A mid-step question writes none: its end neither wakes the asker nor
   * enters its history.
   */
  private async notifyParent(
    child: RuntimeTaskRow,
  ): Promise<InsertedMessage | undefined> {
    if (child.parentId === null || isMidStepQuestion(child)) return undefined;

    const status = TaskEndStatusSchema.parse(child.status);

    const payload: ChildFinishedPayload = {
      taskId: child.taskId,
      status,
      ...(status === completed && { result: child.result }),
      ...(child.failure !== null && { failure: child.failure as TaskFailure }),
      durationMs: Math.max(
        0,
        // The write that ended the child set it.
        child.finishedAt!.getTime() - child.createdAt.getTime(),
      ),
    };

    return this.inbox.insertMessage({
      recipientId: child.parentId,
      ownerId: child.ownerId,
      kind: CHILD_FINISHED_KIND,
      payload,
      revive: false,
      finishedChild: child,
    });
  }
}
