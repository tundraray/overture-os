import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { union } from 'drizzle-orm/pg-core';

import type { TrackerTaskStatus } from '@overture-os/contracts';

import type { Db } from '../db';
import {
  agents,
  conversations,
  runtimeTasks,
  trackerTaskConversations,
  trackerTaskRuns,
  trackerTasks,
} from '../schema';

import { containsPattern } from './contains-pattern';
import { seesRootProject } from './project-visibility';

export type TrackerTaskRow = typeof trackerTasks.$inferSelect;

export type NewTrackerTaskRow = Omit<
  typeof trackerTasks.$inferInsert,
  'id' | 'ledBy' | 'createdAt' | 'updatedAt'
>;
/** The fields a change of a task writes; every change raises `updated_at`. */
export type TrackerTaskChange = Partial<
  Pick<
    TrackerTaskRow,
    | 'title'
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

/** A task with its agent and the conversation its runs write to. */
export type TrackerTaskListRow = {
  readonly task: TrackerTaskRow;
  /** Null for the chat agent, as `agentKind` is. */
  readonly agentName: string | null;
  readonly agentKind: string | null;
  /** Null without a conversation and for one of a project the owner does not see. */
  readonly conversationTitle: string | null;
  /** The conversation is not deleted and its project does not hide it from the owner. */
  readonly conversationOpen: boolean;
  /** A run of the task opened the conversation. */
  readonly conversationOwn: boolean;
};

/** A task or an activity whose run is ahead: who takes its message. */
export type AheadTaskRow = Pick<
  TrackerTaskRow,
  'id' | 'title' | 'ledBy' | 'agentId'
>;

/** A task or an activity that wrote or writes into a conversation; `opened` — a run of it opened the conversation. */
export type ConversationTrackerTaskRow = Pick<
  TrackerTaskRow,
  'id' | 'title' | 'ledBy'
> & { readonly opened: boolean };

/** The user's own tasks; an activity of the assistant is as absent here as a missing row. */
const isUserTask = eq(trackerTasks.ledBy, 'user');

const ownedBy = (ownerId: string) =>
  and(eq(trackerTasks.ownerId, ownerId), isUserTask);

const ownedTask = (id: string, ownerId: string) =>
  and(eq(trackerTasks.id, id), ownedBy(ownerId));

/** The text is in the title or the instruction, case aside. */
const mentions = (text: string) => {
  const pattern = containsPattern(text);
  return or(
    ilike(trackerTasks.title, pattern),
    ilike(trackerTasks.instruction, pattern),
  );
};

/**
 * Drizzle queries of `tracker_tasks`. Every read and write of a task is under its owner. The activities of the
 * assistant in the same table belong to `AssistantActivitiesRepository`; only `findWork`, `listAhead`, `listDue`,
 * `hold`, `change` and `ofConversation` take both.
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

  /** The owner's task or activity; another owner's is as absent as a missing one. */
  async findWork(
    id: string,
    ownerId: string,
  ): Promise<TrackerTaskRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(trackerTasks)
      .where(and(eq(trackerTasks.id, id), eq(trackerTasks.ownerId, ownerId)));
    return row;
  }

  /** The owner's tasks and activities with a run ahead, the nearest first. */
  listAhead(ownerId: string): Promise<AheadTaskRow[]> {
    return this.db.client
      .select({
        id: trackerTasks.id,
        title: trackerTasks.title,
        ledBy: trackerTasks.ledBy,
        agentId: trackerTasks.agentId,
      })
      .from(trackerTasks)
      .where(
        and(
          eq(trackerTasks.ownerId, ownerId),
          isNotNull(trackerTasks.nextRunAt),
        ),
      )
      .orderBy(asc(trackerTasks.nextRunAt), asc(trackerTasks.id));
  }

  /** The owner's tasks, recently changed first; with `text`, only those that have it in the title or the instruction. */
  list(ownerId: string, text?: string): Promise<TrackerTaskListRow[]> {
    return this.listRows(
      and(ownedBy(ownerId), text === undefined ? undefined : mentions(text)),
    ).orderBy(desc(trackerTasks.updatedAt), desc(trackerTasks.id));
  }

  /** The owner's task as a list row; another owner's is as absent as a missing one. */
  async findListed(
    id: string,
    ownerId: string,
  ): Promise<TrackerTaskListRow | undefined> {
    const [row] = await this.listRows(ownedTask(id, ownerId));
    return row;
  }

  /** The owner's tasks in one of `statuses`, recently changed first. */
  withStatus(
    ownerId: string,
    statuses: readonly TrackerTaskStatus[],
  ): Promise<TrackerTaskRow[]> {
    return this.db.client
      .select()
      .from(trackerTasks)
      .where(and(ownedBy(ownerId), inArray(trackerTasks.status, [...statuses])))
      .orderBy(desc(trackerTasks.updatedAt), desc(trackerTasks.id));
  }

  /** The subtasks of the owner's task, every status, oldest first. */
  subtasks(parentId: string, ownerId: string): Promise<TrackerTaskRow[]> {
    return this.db.client
      .select()
      .from(trackerTasks)
      .where(and(ownedBy(ownerId), eq(trackerTasks.parentId, parentId)))
      .orderBy(asc(trackerTasks.createdAt), asc(trackerTasks.id));
  }

  /**
   * The owner's tasks, recently changed first, at most `limit`; with `titleFragment`, only those whose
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
   * Replaces the title `initial` of the owner's task and raises `updated_at`; `undefined` when the task has another
   * title by now or is gone.
   */
  async retitle(
    id: string,
    ownerId: string,
    initial: string,
    title: string,
  ): Promise<TrackerTaskRow | undefined> {
    const [row] = await this.db.client
      .update(trackerTasks)
      .set({ title, updatedAt: sql`now()` })
      .where(and(ownedTask(id, ownerId), eq(trackerTasks.title, initial)))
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

  /** Changes a task or an activity the caller has read as its owner's or holds, and raises `updated_at`. */
  async change(
    id: string,
    change: TrackerTaskChange & Partial<Pick<TrackerTaskRow, 'status'>>,
  ): Promise<void> {
    await this.db.client
      .update(trackerTasks)
      .set({ ...change, updatedAt: sql`now()` })
      .where(eq(trackerTasks.id, id));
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

  /** Deletes the owner's task with its runs; false for another owner's or a missing one. */
  async delete(id: string, ownerId: string): Promise<boolean> {
    const deleted = await this.db.client
      .delete(trackerTasks)
      .where(ownedTask(id, ownerId))
      .returning({ id: trackerTasks.id });
    return deleted.length > 0;
  }

  /** The conversations these tasks wrote or write to, deleted ones too. */
  async conversationIds(taskIds: readonly string[]): Promise<string[]> {
    if (taskIds.length === 0) return [];
    const rows = await union(
      this.db.client
        .select({ id: trackerTasks.conversationId })
        .from(trackerTasks)
        .where(inArray(trackerTasks.id, [...taskIds])),
      this.db.client
        .select({ id: trackerTaskRuns.conversationId })
        .from(trackerTaskRuns)
        .where(inArray(trackerTaskRuns.taskId, [...taskIds])),
    );
    return rows.flatMap(({ id }) => (id === null ? [] : [id]));
  }

  /** The tasks and activities that wrote or write into the conversation, oldest first. */
  ofConversation(
    conversationId: string,
  ): Promise<ConversationTrackerTaskRow[]> {
    return this.db.client
      .select({
        id: trackerTasks.id,
        title: trackerTasks.title,
        ledBy: trackerTasks.ledBy,
        opened: sql<boolean>`coalesce(bool_or(${trackerTaskRuns.opened}), false)`,
      })
      .from(trackerTasks)
      .leftJoin(
        trackerTaskRuns,
        and(
          eq(trackerTaskRuns.taskId, trackerTasks.id),
          eq(trackerTaskRuns.conversationId, conversationId),
        ),
      )
      .where(
        or(
          eq(trackerTasks.conversationId, conversationId),
          isNotNull(trackerTaskRuns.id),
        ),
      )
      .groupBy(trackerTasks.id)
      .orderBy(asc(trackerTasks.createdAt), asc(trackerTasks.id));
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

  private listRows(where: SQL | undefined) {
    return this.db.client
      .select({
        task: trackerTasks,
        agentName: agents.name,
        agentKind: agents.kind,
        conversationTitle: conversations.title,
        conversationOpen: sql<boolean>`${runtimeTasks.taskId} is not null`,
        conversationOwn: sql<boolean>`exists (select 1 from ${trackerTaskRuns} opening where opening.task_id = ${trackerTasks.id} and opening.conversation_id = ${trackerTasks.conversationId} and opening.opened)`,
      })
      .from(trackerTasks)
      .leftJoin(agents, eq(agents.id, trackerTasks.agentId))
      .leftJoin(
        conversations,
        and(
          eq(conversations.id, trackerTasks.conversationId),
          seesRootProject(conversations.projectId, trackerTasks.ownerId),
        ),
      )
      .leftJoin(
        runtimeTasks,
        and(
          eq(runtimeTasks.taskId, conversations.id),
          isNull(runtimeTasks.deletedAt),
        ),
      )
      .where(where)
      .$dynamic();
  }
}
