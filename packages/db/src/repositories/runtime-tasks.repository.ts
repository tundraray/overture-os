import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNull,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { alias, type PgUpdateSetSource } from 'drizzle-orm/pg-core';

import {
  LIMITED_AGENT_TASK_TYPES,
  TaskStatusSchema,
  type TaskStatus,
  type WaitReason,
} from '@overture-os/contracts';

import type { Db } from '../db';
import { conversations, runtimeTasks } from '../schema';

export type RuntimeTaskRow = typeof runtimeTasks.$inferSelect;

/** Which row {@link RuntimeTasksRepository.updateGuarded} may touch. */
export interface RuntimeTaskRowGuard {
  taskId: string;
  /** Statuses the row must be in. */
  from: readonly TaskStatus[];
  /** The row matches only with this `attempt`. */
  attempt?: number;
  /** The row matches only while it waits for this reason. */
  waitReason?: WaitReason;
}

/**
 * The closed set of a guarded write: the runtime says what changes, this repository builds the SQL.
 * An empty set holds the row (`updated_at` only).
 */
export interface RuntimeTaskWrite {
  /**
   * The new status. With it `wait_reason` becomes `waitReason` (null without one) and `finished_at`
   * becomes `now()` with `finishedNow`, null without it.
   */
  status?: TaskStatus;
  waitReason?: WaitReason;
  finishedNow?: boolean;
  /** `attempt + 1`: the step in flight, if any, is no longer current. */
  nextAttempt?: boolean;
  stepNo?: number;
  recoveries?: number;
  result?: unknown;
  failure?: unknown;
}

function writeColumns(
  write: RuntimeTaskWrite,
): PgUpdateSetSource<typeof runtimeTasks> {
  const { status, waitReason, finishedNow, nextAttempt, ...values } = write;
  return {
    ...values,
    ...(status !== undefined && {
      status,
      waitReason: waitReason ?? null,
      finishedAt: finishedNow ? sql`now()` : null,
    }),
    ...(nextAttempt && { attempt: sql`${runtimeTasks.attempt} + 1` }),
  };
}

const { queued, running, waiting } = TaskStatusSchema.enum;

/** The running agents of a ready task's owner, counted inside the claim's query. */
const ownerRunning = alias(runtimeTasks, 'owner_running');

/** An unfinished task of a tree with the agent that leads its part of the tree. */
export type UnfinishedTaskRow = Pick<
  RuntimeTaskRow,
  | 'taskId'
  | 'type'
  | 'ownerId'
  | 'parentId'
  | 'rootId'
  | 'status'
  | 'waitReason'
  | 'input'
  | 'createdAt'
  | 'updatedAt'
> & {
  /** The child of the root this task is or works under; `null` for the root itself. */
  readonly topId: string | null;
  /** The agent's description and whether it is interrupted; `null` for a task that is not an agent. */
  readonly description: string | null;
  readonly interrupted: boolean | null;
};

/** A task of a tree without its input and result, finished or not. */
export type TreeTaskRow = Pick<
  RuntimeTaskRow,
  'taskId' | 'rootId' | 'parentId' | 'status' | 'finishedAt'
> & {
  /** The parent's call that started the agent, the same for every run of one assignment and for the agents of one list; `null` for a root and a task that is not an agent. */
  readonly startCallId: string | null;
  /** The agent's description; `null` for a task that is not an agent. */
  readonly description: string | null;
  /** Why a `failed` task failed; `null` otherwise. */
  readonly failureReason: string | null;
};

export type NewRuntimeTaskRow = Pick<
  typeof runtimeTasks.$inferInsert,
  | 'taskId'
  | 'type'
  | 'ownerId'
  | 'parentId'
  | 'rootId'
  | 'depth'
  | 'input'
  | 'awaitedStep'
  | 'exclusiveKey'
> & {
  /** The task starts `waiting` for messages instead of `queued`. */
  readonly waiting?: true;
};

/**
 * Drizzle queries of `runtime_tasks`. Task rows change only through {@link updateGuarded}, except the deletion mark of
 * {@link markDeleted}. A task with `deleted_at` answers as a missing one in
 * `findOwned` and `listTree`.
 */
export class RuntimeTasksRepository {
  constructor(private readonly db: Db) {}

  /** Whether the task row exists, deleted or not. */
  async exists(taskId: string): Promise<boolean> {
    const rows = await this.db.client
      .select({ taskId: runtimeTasks.taskId })
      .from(runtimeTasks)
      .where(eq(runtimeTasks.taskId, taskId));
    return rows.length > 0;
  }

  /** Every child of the given tasks, finished or not, in `task_id` order. */
  async listChildren(parentIds: readonly string[]): Promise<RuntimeTaskRow[]> {
    if (parentIds.length === 0) return [];
    return this.db.client
      .select()
      .from(runtimeTasks)
      .where(inArray(runtimeTasks.parentId, [...parentIds]))
      .orderBy(asc(runtimeTasks.taskId));
  }

  /**
   * How many children of the parent with `awaited_step` = `stepNo` are unfinished (KD-2): the
   * children the parent waits for when its `step_no` is `stepNo`.
   */
  async countUnfinishedAwaited(
    parentId: string,
    stepNo: number,
  ): Promise<number> {
    const [row] = await this.db.client
      .select({ count: sql<number>`count(*)::int` })
      .from(runtimeTasks)
      .where(
        and(
          eq(runtimeTasks.parentId, parentId),
          eq(runtimeTasks.awaitedStep, stepNo),
          inArray(runtimeTasks.status, [queued, running, waiting]),
        ),
      );
    return row?.count ?? 0;
  }

  /** Whether an unfinished awaited child of `type` waits for the parent's step `stepNo`. */
  async hasUnfinishedAwaitedOfType(
    parentId: string,
    stepNo: number,
    type: string,
  ): Promise<boolean> {
    const [row] = await this.db.client
      .select({ taskId: runtimeTasks.taskId })
      .from(runtimeTasks)
      .where(
        and(
          eq(runtimeTasks.parentId, parentId),
          eq(runtimeTasks.awaitedStep, stepNo),
          eq(runtimeTasks.type, type),
          inArray(runtimeTasks.status, [queued, running, waiting]),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /**
   * The owner's task; another owner's or a deleted one answers as a missing one. A `null` owner finds only a task
   * of the platform's own work: the runtime passes it for a message between such tasks, a user never has it.
   */
  async findOwned(
    taskId: string,
    ownerId: string | null,
  ): Promise<RuntimeTaskRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(runtimeTasks)
      .where(
        and(
          eq(runtimeTasks.taskId, taskId),
          ownerId === null
            ? isNull(runtimeTasks.ownerId)
            : eq(runtimeTasks.ownerId, ownerId),
          isNull(runtimeTasks.deletedAt),
        ),
      );
    return row;
  }

  /** Every task of the owner's tree in creation order; none of another's, deleted or missing tree. */
  listTree(rootId: string, ownerId: string): Promise<RuntimeTaskRow[]> {
    return this.db.client
      .select()
      .from(runtimeTasks)
      .where(
        and(
          eq(runtimeTasks.rootId, rootId),
          eq(runtimeTasks.ownerId, ownerId),
          isNull(runtimeTasks.deletedAt),
        ),
      )
      .orderBy(asc(runtimeTasks.createdSeq));
  }

  /**
   * Marks every task of the tree deleted (`stopTree`),
   * so the mark is not a guarded write: no step of the stopped tree can commit any more.
   */
  async markDeleted(rootId: string): Promise<void> {
    await this.db.client
      .update(runtimeTasks)
      .set({ deletedAt: sql`now()` })
      .where(eq(runtimeTasks.rootId, rootId));
  }

  /**
   * Inserts a task in `queued`, or `waiting` for messages with `waiting`. `undefined` when the id is already taken or the exclusive key is
   * held by an unfinished task of the type: the insert waits for a concurrent one of the same id or
   * key to commit and then writes nothing, raising no error, so the caller's transaction goes on.
   * The conflict clause has no target, so any unique index on this table is silent here and reads as
   * "id or key taken": a future unique index must be handled explicitly.
   */
  async insert(task: NewRuntimeTaskRow): Promise<RuntimeTaskRow | undefined> {
    const { waiting: startsWaiting, ...row } = task;
    const [inserted] = await this.db.client
      .insert(runtimeTasks)
      .values(
        startsWaiting
          ? { ...row, status: waiting, waitReason: 'messages' }
          : { ...row, status: queued },
      )
      .onConflictDoNothing()
      .returning();
    return inserted;
  }

  /** The task, deleted or not. */
  async find(taskId: string): Promise<RuntimeTaskRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(runtimeTasks)
      .where(eq(runtimeTasks.taskId, taskId));
    return row;
  }

  /**
   * The oldest `queued` task of the given types outside a deleted tree whose owner runs fewer agents under
   * the limit than `perOwner` (turn-context KD-7): a full owner's agent is skipped, not waited on. `0` — no limit; a
   * task without an owner, or one of a type outside `LIMITED_AGENT_TASK_TYPES`, is never limited.
   */
  async findReady(
    types: readonly string[],
    perOwner: number,
  ): Promise<string | undefined> {
    const [ready] = await this.db.client
      .select({ taskId: runtimeTasks.taskId })
      .from(runtimeTasks)
      .where(
        and(
          eq(runtimeTasks.status, queued),
          inArray(runtimeTasks.type, [...types]),
          // A task of a deleted tree is never claimed, even one a message revived during the deletion.
          isNull(runtimeTasks.deletedAt),
          perOwner === 0
            ? undefined
            : or(
                isNull(runtimeTasks.ownerId),
                notInArray(runtimeTasks.type, [...LIMITED_AGENT_TASK_TYPES]),
                sql`${this.db.client
                  .select({ count: count() })
                  .from(ownerRunning)
                  .where(
                    and(
                      eq(ownerRunning.ownerId, runtimeTasks.ownerId),
                      eq(ownerRunning.status, running),
                      inArray(ownerRunning.type, [...LIMITED_AGENT_TASK_TYPES]),
                    ),
                  )} < ${perOwner}`,
              ),
        ),
      )
      .orderBy(asc(runtimeTasks.createdAt), asc(runtimeTasks.taskId))
      .limit(1);
    return ready?.taskId;
  }

  /**
   * The owner's `waiting` tasks of one type that are not deleted, oldest first: his open questions for the question
   * type (personal-token KD-3). A user has few of them, so the caller picks by their input. With `rootIds`, only
   * those of the given trees, found by `runtime_tasks_root_idx`.
   */
  listWaitingOfType(
    ownerId: string,
    type: string,
    rootIds?: readonly string[],
  ): Promise<RuntimeTaskRow[]> {
    return this.db.client
      .select()
      .from(runtimeTasks)
      .where(
        and(
          eq(runtimeTasks.ownerId, ownerId),
          eq(runtimeTasks.type, type),
          eq(runtimeTasks.status, waiting),
          isNull(runtimeTasks.deletedAt),
          rootIds === undefined
            ? undefined
            : inArray(runtimeTasks.rootId, [...rootIds]),
        ),
      )
      .orderBy(asc(runtimeTasks.createdSeq));
  }

  /** Every task of the owner's given trees in creation order, without inputs and results. */
  listTrees(
    rootIds: readonly string[],
    ownerId: string,
  ): Promise<TreeTaskRow[]> {
    if (rootIds.length === 0) return Promise.resolve([]);
    return this.db.client
      .select({
        taskId: runtimeTasks.taskId,
        rootId: runtimeTasks.rootId,
        parentId: runtimeTasks.parentId,
        status: runtimeTasks.status,
        finishedAt: runtimeTasks.finishedAt,
        startCallId: conversations.startCallId,
        description: conversations.description,
        failureReason: sql<string | null>`${runtimeTasks.failure} ->> 'reason'`,
      })
      .from(runtimeTasks)
      .leftJoin(conversations, eq(conversations.id, runtimeTasks.taskId))
      .where(
        and(
          inArray(runtimeTasks.rootId, [...rootIds]),
          eq(runtimeTasks.ownerId, ownerId),
          isNull(runtimeTasks.deletedAt),
        ),
      )
      .orderBy(asc(runtimeTasks.createdSeq));
  }

  /** The start of the report of each of these completed agents: `maxChars` characters, a cut one with an ellipsis after them. */
  async reportStarts(
    taskIds: readonly string[],
    maxChars: number,
  ): Promise<{ taskId: string; text: string }[]> {
    if (taskIds.length === 0) return [];
    const report = sql`(${runtimeTasks.result} ->> 'report')`;
    return this.db.client
      .select({
        taskId: runtimeTasks.taskId,
        text: sql<string>`left(${report}, ${maxChars}::int) || case when length(${report}) > ${maxChars}::int then '…' else '' end`,
      })
      .from(runtimeTasks)
      .where(
        and(
          inArray(runtimeTasks.taskId, [...taskIds]),
          eq(runtimeTasks.status, TaskStatusSchema.enum.completed),
        ),
      );
  }

  /** The unfinished tasks of the owner's given trees, in creation order: agents, questions and scripts. */
  listUnfinished(
    rootIds: readonly string[],
    ownerId: string,
  ): Promise<UnfinishedTaskRow[]> {
    if (rootIds.length === 0) return Promise.resolve([]);
    const isUnfinishedOfTrees = and(
      inArray(runtimeTasks.rootId, [...rootIds]),
      eq(runtimeTasks.ownerId, ownerId),
      inArray(runtimeTasks.status, [queued, running, waiting]),
      isNull(runtimeTasks.deletedAt),
    );
    // From each of the tasks up to the child of its root, which may itself have finished.
    const lineage = sql`(
      with recursive up (task_id, top_id, parent_id, depth) as (
        select task_id, task_id, parent_id, depth from ${runtimeTasks} where ${isUnfinishedOfTrees}
        union all
        select up.task_id, parent.task_id, parent.parent_id, parent.depth
          from up join ${runtimeTasks} parent on parent.task_id = up.parent_id
         where up.depth > 1
      ) select task_id, top_id from up where depth = 1) lineage`;
    return this.db.client
      .select({
        taskId: runtimeTasks.taskId,
        type: runtimeTasks.type,
        ownerId: runtimeTasks.ownerId,
        parentId: runtimeTasks.parentId,
        rootId: runtimeTasks.rootId,
        status: runtimeTasks.status,
        waitReason: runtimeTasks.waitReason,
        input: runtimeTasks.input,
        createdAt: runtimeTasks.createdAt,
        updatedAt: runtimeTasks.updatedAt,
        topId: sql<string | null>`lineage.top_id`,
        description: conversations.description,
        interrupted: conversations.interrupted,
      })
      .from(runtimeTasks)
      .leftJoin(conversations, eq(conversations.id, runtimeTasks.taskId))
      .leftJoin(lineage, sql`lineage.task_id = ${runtimeTasks.taskId}`)
      .where(isUnfinishedOfTrees)
      .orderBy(asc(runtimeTasks.createdSeq));
  }

  /** How many of the owner's agents that take a place in the limit are `running`. */
  async countRunningOfOwner(ownerId: string): Promise<number> {
    const [row] = await this.db.client
      .select({ count: count() })
      .from(runtimeTasks)
      .where(
        and(
          eq(runtimeTasks.ownerId, ownerId),
          eq(runtimeTasks.status, running),
          inArray(runtimeTasks.type, [...LIMITED_AGENT_TASK_TYPES]),
        ),
      );
    return row?.count ?? 0;
  }

  /** Every `running` task of the given types with the attempt that claimed it. */
  listRunning(
    types: readonly string[],
  ): Promise<{ taskId: string; attempt: number }[]> {
    return this.db.client
      .select({ taskId: runtimeTasks.taskId, attempt: runtimeTasks.attempt })
      .from(runtimeTasks)
      .where(
        and(
          eq(runtimeTasks.status, running),
          inArray(runtimeTasks.type, [...types]),
        ),
      );
  }

  /**
   * The only write of a `runtime_tasks` row besides {@link insert} and {@link markDeleted}: one UPDATE of the columns of `write` and `updated_at`, guarded by the
   * allowed source statuses and, when given, by the attempt (fencing, ADR-0001) and the wait reason. Returns the updated row, or `undefined`
   * when the guard matched nothing — the write is fenced and dropped. Which columns a change sets
   * and which changes are allowed is the rule of the runtime's `Tasks`, the only caller.
   */
  async updateGuarded(
    guard: RuntimeTaskRowGuard,
    write: RuntimeTaskWrite,
  ): Promise<RuntimeTaskRow | undefined> {
    const [row] = await this.db.client
      .update(runtimeTasks)
      .set({ ...writeColumns(write), updatedAt: sql`now()` })
      .where(
        and(
          eq(runtimeTasks.taskId, guard.taskId),
          inArray(runtimeTasks.status, [...guard.from]),
          guard.attempt === undefined
            ? undefined
            : eq(runtimeTasks.attempt, guard.attempt),
          guard.waitReason === undefined
            ? undefined
            : eq(runtimeTasks.waitReason, guard.waitReason),
        ),
      )
      .returning();
    return row;
  }

  /**
   * `pg_notify` of `data` as JSON on `channel`. In an open transaction listeners get it when the
   * transaction commits, and Postgres folds equal notifications of one transaction into one; outside one
   * it goes at once. The one sender of the live channels: `runtime_tree`, `conversation_change` and
   * `agent_text_delta`.
   */
  async notify(channel: string, data: object): Promise<void> {
    const payload = JSON.stringify(data);
    await this.db.client.execute(sql`select pg_notify(${channel}, ${payload})`);
  }
}
