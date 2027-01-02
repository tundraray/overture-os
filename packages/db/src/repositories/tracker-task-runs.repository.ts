import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { Db } from '../db';
import {
  conversations,
  messages,
  runtimeTasks,
  trackerTaskRuns,
  trackerTasks,
} from '../schema';
import { messageText } from '../schema/messages';

import { seesRootProject } from './project-visibility';

export type TrackerTaskRunRow = typeof trackerTaskRuns.$inferSelect;

export type NewTrackerTaskRunRow = Pick<
  typeof trackerTaskRuns.$inferInsert,
  'taskId' | 'conversationId' | 'opened' | 'refusal'
>;

/** A run with its conversation and its answer. */
export type TrackerTaskRunListRow = {
  readonly run: TrackerTaskRunRow;
  /** Null for a refused run and for a conversation of a project the owner does not see. */
  readonly conversationTitle: string | null;
  /** The conversation is not deleted and its project does not hide it from the owner; false for a refused run. */
  readonly conversationOpen: boolean;
  /** Null without an answer and for a conversation of a project the owner does not see. */
  readonly answerText: string | null;
  /** The answer is after the «seen through» mark of a conversation the owner may open. */
  readonly unread: boolean;
};

/** The last run of a task into a conversation, still without an answer. */
export type UnansweredRunRow = {
  readonly runId: string;
  readonly task: typeof trackerTasks.$inferSelect;
  /** A run of the task opened the conversation. */
  readonly openedByTask: boolean;
};

const latest = alias(trackerTaskRuns, 'latest_run');

/** Drizzle queries of `tracker_task_runs`: the runs of the user's tasks and of the assistant's activities. */
export class TrackerTaskRunsRepository {
  constructor(private readonly db: Db) {}

  async insert(row: NewTrackerTaskRunRow): Promise<TrackerTaskRunRow> {
    const [inserted] = await this.db.client
      .insert(trackerTaskRuns)
      .values(row)
      .returning();

    if (inserted === undefined) {
      throw new Error('tracker_task_runs insert returned no row');
    }

    return inserted;
  }

  /** A page of the runs of the owner's task after `after`, latest first; empty for another owner's task. */
  page(query: {
    readonly taskId: string;
    readonly ownerId: string;
    readonly limit: number;
    readonly after?: { readonly createdAt: Date; readonly id: string };
  }): Promise<TrackerTaskRunListRow[]> {
    const { taskId, ownerId, limit, after } = query;
    return this.runs()
      .where(
        and(
          eq(trackerTaskRuns.taskId, taskId),
          eq(trackerTasks.ownerId, ownerId),
          after === undefined
            ? undefined
            : or(
                lt(trackerTaskRuns.createdAt, after.createdAt),
                and(
                  eq(trackerTaskRuns.createdAt, after.createdAt),
                  lt(trackerTaskRuns.id, after.id),
                ),
              ),
        ),
      )
      .orderBy(desc(trackerTaskRuns.createdAt), desc(trackerTaskRuns.id))
      .limit(limit);
  }

  /** Every run of the owner's task or activity, a refused one too, oldest first; empty for another owner's. */
  all(taskId: string, ownerId: string): Promise<TrackerTaskRunListRow[]> {
    return this.runs()
      .where(
        and(
          eq(trackerTaskRuns.taskId, taskId),
          eq(trackerTasks.ownerId, ownerId),
        ),
      )
      .orderBy(asc(trackerTaskRuns.createdAt), asc(trackerTaskRuns.id));
  }

  /** The last run of each of the owner's tasks, a refused one too; a task without runs is absent. */
  lastOf(
    taskIds: readonly string[],
    ownerId: string,
  ): Promise<TrackerTaskRunListRow[]> {
    if (taskIds.length === 0) return Promise.resolve([]);

    return this.runs().where(
      and(
        inArray(trackerTaskRuns.taskId, [...taskIds]),
        eq(trackerTasks.ownerId, ownerId),
        eq(
          trackerTaskRuns.id,
          this.db.client
            .select({ id: latest.id })
            .from(latest)
            .where(eq(latest.taskId, trackerTasks.id))
            .orderBy(desc(latest.createdAt), desc(latest.id))
            .limit(1),
        ),
      ),
    );
  }

  /** The last run of the task, a refused one too. */
  async last(taskId: string): Promise<TrackerTaskRunRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(trackerTaskRuns)
      .where(eq(trackerTaskRuns.taskId, taskId))
      .orderBy(desc(trackerTaskRuns.createdAt), desc(trackerTaskRuns.id))
      .limit(1);

    return row;
  }

  /** The last run of each task that went to the conversation, only while it has no answer. */
  unansweredIn(conversationId: string): Promise<UnansweredRunRow[]> {
    const last = this.db.client
      .selectDistinctOn([trackerTaskRuns.taskId])
      .from(trackerTaskRuns)
      .where(eq(trackerTaskRuns.conversationId, conversationId))
      .orderBy(
        trackerTaskRuns.taskId,
        desc(trackerTaskRuns.createdAt),
        desc(trackerTaskRuns.id),
      )
      .as('last_run');

    return this.db.client
      .select({
        runId: last.id,
        task: trackerTasks,
        openedByTask: sql<boolean>`exists (select 1 from ${trackerTaskRuns} opening where opening.task_id = ${last.taskId} and opening.conversation_id = ${last.conversationId} and opening.opened)`,
      })
      .from(last)
      .innerJoin(trackerTasks, eq(trackerTasks.id, last.taskId))
      .where(isNull(last.answerSeq));
  }

  /** Links the run to the message that answers it; a run that has an answer keeps it. */
  async setAnswer(id: string, answerSeq: number): Promise<void> {
    await this.db.client
      .update(trackerTaskRuns)
      .set({ answerSeq })
      .where(
        and(eq(trackerTaskRuns.id, id), isNull(trackerTaskRuns.answerSeq)),
      );
  }

  private runs() {
    return this.db.client
      .select({
        run: trackerTaskRuns,
        conversationTitle: conversations.title,
        conversationOpen: sql<boolean>`${runtimeTasks.taskId} is not null`,
        answerText: sql<string | null>`${messageText(messages.content)}`,
        unread: sql<boolean>`(${runtimeTasks.taskId} is not null and ${messages.seq} is not null and ${messages.seq} > ${conversations.seenThroughSeq})`,
      })
      .from(trackerTaskRuns)
      .innerJoin(trackerTasks, eq(trackerTasks.id, trackerTaskRuns.taskId))
      .leftJoin(
        conversations,
        and(
          eq(conversations.id, trackerTaskRuns.conversationId),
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
      .leftJoin(
        messages,
        and(
          eq(messages.conversationId, conversations.id),
          eq(messages.seq, trackerTaskRuns.answerSeq),
        ),
      )
      .$dynamic();
  }
}
