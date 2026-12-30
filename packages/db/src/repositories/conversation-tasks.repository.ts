import { and, asc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';

import {
  SessionTaskStatusSchema,
  type SessionTaskStatus,
} from '@overture-os/contracts';

import type { Db } from '../db';
import { conversations, conversationTasks } from '../schema';

/** A task of a session's list (deep-agents design-task-list.md, Data Model). */
export interface SessionTask {
  /** Its number in the session, from 1; never given again. */
  readonly number: number;
  readonly subject: string;
  readonly description: string;
  readonly progressLabel: string | null;
  readonly status: SessionTaskStatus;
}

/** What a step writes: the tasks created or changed, whole, the numbers deleted and the new counter. */
export interface SessionTasksWrite {
  readonly written: readonly SessionTask[];
  readonly deleted: readonly number[];
  readonly lastNumber: number;
}

/**
 * Drizzle queries of `conversation_tasks` and `conversations.last_task_number` (KD-1, KD-3). Only the steps of the session write them, one at
 * a time and in the step's commit, so the list changes together with the `tool_result` of the call that
 * changed it. No method opens a transaction.
 */
export class ConversationTasksRepository {
  constructor(private readonly db: Db) {}

  /** The session's tasks by number; empty for a session without a list. */
  async list(sessionId: string): Promise<SessionTask[]> {
    const rows = await this.db.client
      .select({
        number: conversationTasks.number,
        subject: conversationTasks.subject,
        description: conversationTasks.description,
        progressLabel: conversationTasks.progressLabel,
        status: conversationTasks.status,
      })
      .from(conversationTasks)
      .where(eq(conversationTasks.conversationId, sessionId))
      .orderBy(asc(conversationTasks.number));
    return rows.map((row) => ({
      ...row,
      status: SessionTaskStatusSchema.parse(row.status),
    }));
  }

  /** The tasks of these sessions in the order of each list: what is done and what is left. */
  async listOf(
    sessionIds: readonly string[],
  ): Promise<Pick<SessionTask, 'subject' | 'status'>[]> {
    if (sessionIds.length === 0) return [];
    const rows = await this.db.client
      .select({
        subject: conversationTasks.subject,
        status: conversationTasks.status,
      })
      .from(conversationTasks)
      .where(inArray(conversationTasks.conversationId, [...sessionIds]))
      .orderBy(
        asc(conversationTasks.conversationId),
        asc(conversationTasks.number),
      );
    return rows.map((row) => ({
      ...row,
      status: SessionTaskStatusSchema.parse(row.status),
    }));
  }

  /** The list and the last number given, as the rules decide on them. */
  async read(
    sessionId: string,
  ): Promise<{ tasks: SessionTask[]; lastNumber: number }> {
    const [session] = await this.db.client
      .select({ lastNumber: conversations.lastTaskNumber })
      .from(conversations)
      .where(eq(conversations.id, sessionId));
    if (session === undefined)
      throw new Error(`Session ${sessionId} has no row`);
    return {
      tasks: await this.list(sessionId),
      lastNumber: session.lastNumber,
    };
  }

  /** Copies the list of `fromId` and its last number into `toId`; returns how many tasks were copied. */
  async copy(fromId: string, toId: string): Promise<number> {
    const copied = await this.db.client.insert(conversationTasks).select(
      this.db.client
        .select({
          ...getTableColumns(conversationTasks),
          conversationId: sql<string>`${toId}::uuid`.as('conversation_id'),
        })
        .from(conversationTasks)
        .where(eq(conversationTasks.conversationId, fromId)),
    );
    await this.db.client
      .update(conversations)
      .set({
        lastTaskNumber: sql`(select source.last_task_number from ${conversations} source where source.id = ${fromId})`,
      })
      .where(eq(conversations.id, toId));
    return copied.rowCount ?? 0;
  }

  /** Writes a decision: the tasks whole (created or replaced), the deletions and the counter. */
  async write(sessionId: string, change: SessionTasksWrite): Promise<void> {
    if (change.deleted.length > 0) {
      await this.db.client
        .delete(conversationTasks)
        .where(
          and(
            eq(conversationTasks.conversationId, sessionId),
            inArray(conversationTasks.number, [...change.deleted]),
          ),
        );
    }
    for (const task of change.written) {
      const row = {
        subject: task.subject,
        description: task.description,
        progressLabel: task.progressLabel,
        status: task.status,
      };
      await this.db.client
        .insert(conversationTasks)
        .values({ conversationId: sessionId, number: task.number, ...row })
        .onConflictDoUpdate({
          target: [conversationTasks.conversationId, conversationTasks.number],
          set: { ...row, updatedAt: sql`now()` },
        });
    }
    await this.db.client
      .update(conversations)
      .set({ lastTaskNumber: change.lastNumber })
      .where(eq(conversations.id, sessionId));
  }
}
