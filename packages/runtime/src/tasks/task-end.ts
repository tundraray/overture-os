import { TaskStatusSchema } from '@overture-os/contracts';
import type { RuntimeTaskRow } from '@overture-os/db';

import type { StepMessage } from '../steps/step-contract';

import type { TaskChange, TaskFailure, TaskValues } from './guarded-transition';
import type { TaskEndStatus } from './task-end-hooks';
import type { Tasks } from './tasks';

const { failed } = TaskStatusSchema.enum;

/**
 * Why a task ended, for its log record: its step (`complete`, `fail`, a handler's exception), a stop
 * of its tree, the answer to a question, the failure of an ancestor, a step lost too many times, an
 * invalid step result or the step time limit.
 */
export type TaskEndCause =
  | 'step'
  | 'stop'
  | 'answer'
  | 'parent_failed'
  | 'recovery'
  | 'invalid_result'
  | 'step_timeout';

/** What one end wrote, collected in the transaction and logged after its commit ({@link taskEndLog}). */
export interface TaskEndRecord {
  /** The task's row after the end (`queued` again when it revived). */
  readonly row: RuntimeTaskRow;
  readonly from: string;
  readonly status: TaskEnd['status'];
  readonly cause: TaskEndCause;
  readonly failure: TaskFailure | undefined;
  /** The `child_finished` to the parent; none for a root. */
  readonly noticeId: string | undefined;
  readonly parentWoken: boolean;
  readonly revived: boolean;
  /** The descendants this end stopped, top-down. */
  readonly stoppedIds: readonly string[];
}

/** What a stop of a tree wrote: the stopped rows and their ends, top-down. */
export interface StoppedTree {
  /** Their steps in this process are cut off after the commit (`TaskEnder.cutOff`). */
  readonly stopped: readonly RuntimeTaskRow[];
  readonly ends: readonly TaskEndRecord[];
}

/**
 * What an end wrote: the task's last row, the descendants a failure stopped and every end of the
 * transaction, this one first.
 */
export interface EndedTask extends StoppedTree {
  readonly row: RuntimeTaskRow;
}

/** The fields every log record about a task carries. */
export const taskLogFields = (task: RuntimeTaskRow) => ({
  taskId: task.taskId,
  rootId: task.rootId,
  ownerId: task.ownerId,
  type: task.type,
  stepNo: task.stepNo,
  attempt: task.attempt,
});

/**
 * The `task ended` record of one end, logged after the commit: `warn` for a failure, by its reason alone — its text may
 * hold what a program of the user printed.
 */
export function taskEndLog(end: TaskEndRecord): {
  readonly level: 'info' | 'warn';
  readonly fields: Record<string, unknown>;
} {
  return {
    level: end.status === failed ? 'warn' : 'info',
    fields: {
      ...taskLogFields(end.row),
      from: end.from,
      to: end.status,
      cause: end.cause,
      failureReason: end.failure?.reason,
      noticeId: end.noticeId,
      parentWoken: end.parentWoken,
      revived: end.revived,
      ...(end.stoppedIds.length > 0 && { stoppedIds: end.stoppedIds }),
    },
  };
}

/** How a task ends. */
export interface TaskEnd {
  status: TaskEndStatus;
  /** The outcome of a `completed` task. */
  result?: unknown;
  /** The reason of a `failed` task, or of a stop that says why. */
  failure?: TaskFailure;
  /** The parent gets no `child_finished`. */
  quiet?: boolean;
  /** Further columns of the same write, e.g. the step counters. */
  fields?: TaskValues;
  /** `attempt + 1`: the step in flight, if any, is no longer current. */
  fence?: boolean;
  /**
   * The messages of a step that failed or was lost: the end marks the pending ones delivered, so a `revive`
   * among them does not requeue the task into the same failure, and hands them to the end hooks.
   */
  delivers?: readonly StepMessage[];
  cause: TaskEndCause;
}

/**
 * A guarded write, by its status and attempt, of a task row the caller's transaction holds: the
 * row a write of this transaction returned (`Tasks.hold`, `Tasks.transition`). No other writer
 * changes such a row, so a write that matches nothing is a bug; it rolls the transaction back.
 */
export async function writeHeld(
  tasks: Tasks,
  task: RuntimeTaskRow,
  change: TaskChange,
): Promise<RuntimeTaskRow> {
  const row = await tasks.transition(
    {
      taskId: task.taskId,
      from: [TaskStatusSchema.parse(task.status)],
      attempt: task.attempt,
    },
    change,
  );

  if (!row) throw new Error(`Write of held task ${task.taskId} matched no row`);

  return row;
}
