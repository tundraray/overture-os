import {
  and,
  arrayContains,
  asc,
  desc,
  eq,
  getTableColumns,
  ilike,
  inArray,
  lte,
  notInArray,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import {
  TrackerTaskPrioritySchema,
  TrackerTaskStatusSchema,
  type TrackerTaskSort,
  type TrackerTaskStatus,
} from '@overture-os/contracts';

import type { Db } from '../db';
import {
  conversations,
  runtimeTasks,
  trackerTaskConversations,
  trackerTaskEvents,
  trackerTasks,
} from '../schema';

import { containsPattern } from './contains-pattern';
import { seesRootProject } from './project-visibility';

export type TrackerTaskRow = typeof trackerTasks.$inferSelect;
export type TrackerTaskLinkRow = typeof trackerTaskConversations.$inferSelect;
export type TrackerTaskEventRow = typeof trackerTaskEvents.$inferSelect;

export type NewTrackerTaskRow = Omit<
  typeof trackerTasks.$inferInsert,
  'id' | 'ledBy' | 'createdAt' | 'updatedAt'
>;
export type NewTrackerTaskLinkRow = Omit<
  typeof trackerTaskConversations.$inferInsert,
  'delegatedAt'
>;
export type NewTrackerTaskEventRow = Omit<
  typeof trackerTaskEvents.$inferInsert,
  'id' | 'createdAt'
>;

/** The fields a change of a task writes; every change raises `updated_at`. */
export type TrackerTaskChange = Partial<
  Pick<
    TrackerTaskRow,
    | 'title'
    | 'description'
    | 'status'
    | 'priority'
    | 'dueDate'
    | 'labels'
    | 'instruction'
    | 'agentId'
    | 'rule'
    | 'timeZone'
    | 'ruleSetAt'
    | 'endsOn'
    | 'nextRunAt'
    | 'paused'
    | 'conversationId'
    | 'newChatPerRun'
    | 'access'
  >
>;

/** A link with its conversation's title now and the deletion mark of its root. */
export type TrackerTaskLinkListRow = {
  readonly link: TrackerTaskLinkRow;
  /** Empty while the conversation has no title. */
  readonly conversationTitle: string;
  readonly conversationDeletedAt: Date | null;
};

/** The link of a conversation with the task it belongs to. */
export type TrackerConversationTaskRow = {
  readonly link: TrackerTaskLinkRow;
  readonly task: TrackerTaskRow;
};

/** A row of the list: the task with its parent's title and the counts of all its subtasks. */
export type TrackerTaskListRow = {
  readonly task: TrackerTaskRow;
  /** `null` for a top-level task. */
  readonly parentTitle: string | null;
  /** Subtasks in `done`. */
  readonly subtasksDone: number;
  /** Subtasks not in `cancelled`. */
  readonly subtasksTotal: number;
};

/** What the list reads: `statuses` absent — every status; `label` — already normalized by the label schema. */
export type TrackerTaskListFilter = {
  readonly ownerId: string;
  readonly statuses?: readonly TrackerTaskStatus[];
  readonly label?: string;
  readonly sort: TrackerTaskSort;
};

/** The user's own tasks; an activity of the assistant is as absent here as a missing row. */
const isUserTask = eq(trackerTasks.ledBy, 'user');

const ownedBy = (ownerId: string) =>
  and(eq(trackerTasks.ownerId, ownerId), isUserTask);

const ownedTask = (id: string, ownerId: string) =>
  and(eq(trackerTasks.id, id), ownedBy(ownerId));

/** The joined conversation while the task's owner sees its project. */
const seenConversation = seesRootProject(
  conversations.projectId,
  trackerTasks.ownerId,
);

const parentTask = alias(trackerTasks, 'parent_task');
const subtask = alias(trackerTasks, 'subtask');

/** Highest priority first: the contract lists the priorities lowest first. */
const priorityRank = sql`array_position(array[${sql.join(
  TrackerTaskPrioritySchema.options.map((priority) => sql`${priority}`),
  sql`, `,
)}]::text[], ${trackerTasks.priority})`;

/** The order of each sort; ties go recently changed first. */
const SORT_ORDER: Record<TrackerTaskSort, readonly SQL[]> = {
  updated: [],
  due_date: [sql`${trackerTasks.dueDate} asc nulls last`],
  priority: [sql`${priorityRank} desc`],
};

/**
 * Drizzle queries of `tracker_tasks`, `tracker_task_conversations` and `tracker_task_events`. Every read and write of
 * a task is under its owner; a feed row is only inserted. The activities of the assistant in the same tables belong to
 * `AssistantActivitiesRepository`; only `listDue` and `hold` take both.
 */
export class TrackerTasksRepository {
  constructor(private readonly db: Db) {}

  async insert(row: NewTrackerTaskRow): Promise<TrackerTaskRow> {
    const [inserted] = await this.db.client
      .insert(trackerTasks)
      .values(row)
      .returning();
    if (inserted === undefined)
      throw new Error('tracker_tasks insert returned no row');
    return inserted;
  }

  /** The owner's task; another owner's is as absent as a missing one. */
  async findOwned(
    id: string,
    ownerId: string,
  ): Promise<TrackerTaskRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(trackerTasks)
      .where(ownedTask(id, ownerId));
    return row;
  }

  /**
   * The owner's tasks and subtasks of the list in one read: the status and label filters and
   * the order are in the query; the parent's title and the subtask counts ignore the filters.
   */
  listOwned(query: TrackerTaskListFilter): Promise<TrackerTaskListRow[]> {
    return this.listRows(
      query.ownerId,
      and(
        query.statuses === undefined
          ? undefined
          : inArray(trackerTasks.status, [...query.statuses]),
        query.label === undefined
          ? undefined
          : arrayContains(trackerTasks.labels, [query.label]),
      ),
    ).orderBy(
      ...SORT_ORDER[query.sort],
      desc(trackerTasks.updatedAt),
      desc(trackerTasks.id),
    );
  }

  /** The owner's task as a list row; another owner's is as absent as a missing one. */
  async findOwnedListed(
    id: string,
    ownerId: string,
  ): Promise<TrackerTaskListRow | undefined> {
    const [row] = await this.listRows(ownerId, eq(trackerTasks.id, id));
    return row;
  }

  /** The subtasks of the owner's task, every status, oldest first. */
  subtasks(parentId: string, ownerId: string): Promise<TrackerTaskListRow[]> {
    return this.listRows(ownerId, eq(trackerTasks.parentId, parentId)).orderBy(
      asc(trackerTasks.createdAt),
      asc(trackerTasks.id),
    );
  }

  /**
   * The owner's tasks of any status, recently changed first, at most `limit`; with `titleFragment`, only those whose
   * title contains it, case aside.
   */
  listByTitle(query: {
    readonly ownerId: string;
    readonly titleFragment?: string;
    readonly limit: number;
  }): Promise<TrackerTaskRow[]> {
    return this.db.client
      .select()
      .from(trackerTasks)
      .where(
        and(
          ownedBy(query.ownerId),
          query.titleFragment === undefined
            ? undefined
            : ilike(trackerTasks.title, containsPattern(query.titleFragment)),
        ),
      )
      .orderBy(desc(trackerTasks.updatedAt), desc(trackerTasks.id))
      .limit(query.limit);
  }

  /** Changes the owner's task and raises `updated_at`; `undefined` for another owner's or a missing one. */
  async update(
    id: string,
    ownerId: string,
    change: TrackerTaskChange,
  ): Promise<TrackerTaskRow | undefined> {
    const [row] = await this.db.client
      .update(trackerTasks)
      .set({ ...change, updatedAt: sql`now()` })
      .where(ownedTask(id, ownerId))
      .returning();
    return row;
  }

  /**
   * Sets the status of the task unless it is in one of `unless`, and raises `updated_at`; `undefined` — the status
   * was left, or the task is gone. The check and the change are one write.
   */
  async updateStatusUnless(
    id: string,
    status: TrackerTaskStatus,
    unless: readonly TrackerTaskStatus[],
  ): Promise<TrackerTaskRow | undefined> {
    const [row] = await this.db.client
      .update(trackerTasks)
      .set({ status, updatedAt: sql`now()` })
      .where(
        and(
          eq(trackerTasks.id, id),
          isUserTask,
          notInArray(trackerTasks.status, [...unless]),
        ),
      )
      .returning();
    return row;
  }

  /**
   * Writes the row of a task or an activity without changing it and returns it fresh: the first write of a claim of a
   * due term, so claims of one row go one after the other.
   */
  async hold(id: string): Promise<TrackerTaskRow | undefined> {
    const [row] = await this.db.client
      .update(trackerTasks)
      .set({ id: sql`${trackerTasks.id}` })
      .where(eq(trackerTasks.id, id))
      .returning();
    return row;
  }

  /** Tasks and activities of every owner whose term has come, earliest first. */
  listDue(now: Date, limit: number): Promise<TrackerTaskRow[]> {
    return this.db.client
      .select()
      .from(trackerTasks)
      .where(lte(trackerTasks.nextRunAt, now))
      .orderBy(asc(trackerTasks.nextRunAt), asc(trackerTasks.id))
      .limit(limit);
  }

  /** Deletes the owner's task with its runs, links and feed; false for another owner's or a missing one. */
  async delete(id: string, ownerId: string): Promise<boolean> {
    const deleted = await this.db.client
      .delete(trackerTasks)
      .where(ownedTask(id, ownerId))
      .returning({ id: trackerTasks.id });
    return deleted.length > 0;
  }

  /** The ids of these tasks' conversations, deleted ones too. */
  async conversationIds(taskIds: readonly string[]): Promise<string[]> {
    if (taskIds.length === 0) return [];
    const rows = await this.db.client
      .select({ id: trackerTaskConversations.conversationId })
      .from(trackerTaskConversations)
      .where(inArray(trackerTaskConversations.taskId, [...taskIds]));
    return rows.map((row) => row.id);
  }

  /**
   * The links of these tasks with their conversations, the latest delegation first; without those of projects the
   * task's owner does not see.
   */
  links(taskIds: readonly string[]): Promise<TrackerTaskLinkListRow[]> {
    if (taskIds.length === 0) return Promise.resolve([]);
    return this.db.client
      .select({
        link: trackerTaskConversations,
        conversationTitle: sql<string>`coalesce(${conversations.title}, '')`,
        conversationDeletedAt: runtimeTasks.deletedAt,
      })
      .from(trackerTaskConversations)
      .innerJoin(
        conversations,
        eq(conversations.id, trackerTaskConversations.conversationId),
      )
      .innerJoin(
        runtimeTasks,
        eq(runtimeTasks.taskId, trackerTaskConversations.conversationId),
      )
      .innerJoin(
        trackerTasks,
        eq(trackerTasks.id, trackerTaskConversations.taskId),
      )
      .where(
        and(
          inArray(trackerTaskConversations.taskId, [...taskIds]),
          seenConversation,
        ),
      )
      .orderBy(
        desc(trackerTaskConversations.delegatedAt),
        desc(trackerTaskConversations.conversationId),
      );
  }

  /** The link of a conversation with its task; `undefined` — the conversation belongs to no task. */
  async findByConversation(
    conversationId: string,
  ): Promise<TrackerConversationTaskRow | undefined> {
    const [row] = await this.db.client
      .select({ link: trackerTaskConversations, task: trackerTasks })
      .from(trackerTaskConversations)
      .innerJoin(
        trackerTasks,
        eq(trackerTasks.id, trackerTaskConversations.taskId),
      )
      .where(eq(trackerTaskConversations.conversationId, conversationId));
    return row;
  }

  /** The owner's tasks these conversations were delegated by, whatever their status; a conversation of no task is absent. */
  tasksOfConversations(
    conversationIds: readonly string[],
    ownerId: string,
  ): Promise<{ conversationId: string; taskId: string }[]> {
    if (conversationIds.length === 0) return Promise.resolve([]);
    return this.db.client
      .select({
        conversationId: trackerTaskConversations.conversationId,
        taskId: trackerTasks.id,
      })
      .from(trackerTaskConversations)
      .innerJoin(
        trackerTasks,
        eq(trackerTasks.id, trackerTaskConversations.taskId),
      )
      .where(
        and(
          inArray(trackerTaskConversations.conversationId, [
            ...conversationIds,
          ]),
          ownedBy(ownerId),
        ),
      );
  }

  async insertLink(row: NewTrackerTaskLinkRow): Promise<void> {
    await this.db.client.insert(trackerTaskConversations).values(row);
  }

  /** The task's feed rows, oldest first; a row of a conversation whose project the task's owner does not see names none. */
  events(taskId: string): Promise<TrackerTaskEventRow[]> {
    return this.db.client
      .select({
        ...getTableColumns(trackerTaskEvents),
        conversationId: conversations.id,
      })
      .from(trackerTaskEvents)
      .innerJoin(trackerTasks, eq(trackerTasks.id, trackerTaskEvents.taskId))
      .leftJoin(
        conversations,
        and(
          eq(conversations.id, trackerTaskEvents.conversationId),
          seenConversation,
        ),
      )
      .where(and(eq(trackerTaskEvents.taskId, taskId), isUserTask))
      .orderBy(asc(trackerTaskEvents.createdAt));
  }

  async insertEvent(row: NewTrackerTaskEventRow): Promise<void> {
    await this.db.client.insert(trackerTaskEvents).values(row);
  }

  /**
   * The owner's tasks matching `where` as list rows: the parent's title by a join, the counts by a grouped read of
   * the owner's subtasks (a subtask has its parent's owner).
   */
  private listRows(ownerId: string, where: SQL | undefined) {
    const counts = this.db.client
      .select({
        parentId: subtask.parentId,
        done: sql<number>`(count(*) filter (where ${subtask.status} = ${TrackerTaskStatusSchema.enum.done}))::int`.as(
          'done',
        ),
        total:
          sql<number>`(count(*) filter (where ${subtask.status} <> ${TrackerTaskStatusSchema.enum.cancelled}))::int`.as(
            'total',
          ),
      })
      .from(subtask)
      .where(eq(subtask.ownerId, ownerId))
      .groupBy(subtask.parentId)
      .as('subtask_counts');
    return this.db.client
      .select({
        task: trackerTasks,
        parentTitle: parentTask.title,
        subtasksDone: sql<number>`coalesce(${counts.done}, 0)`,
        subtasksTotal: sql<number>`coalesce(${counts.total}, 0)`,
      })
      .from(trackerTasks)
      .leftJoin(parentTask, eq(parentTask.id, trackerTasks.parentId))
      .leftJoin(counts, eq(counts.parentId, trackerTasks.id))
      .where(and(ownedBy(ownerId), where))
      .$dynamic();
  }
}
