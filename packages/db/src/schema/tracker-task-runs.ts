import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { SendRefusalSchema } from '@overture-os/contracts';

import { app } from './app';
import { conversations } from './conversations';
import { isOneOf } from './helpers';
import { messages } from './messages';
import { trackerTasks } from './tracker-tasks';

/**
 * The runs of a task: one row per attempt to send its instruction, holding either the conversation it went to or the
 * reason it was refused. Goes with the task by cascade. The conversation and answer keys have no cascade: a
 * conversation is deleted by a mark and keeps its messages.
 */
export const trackerTaskRuns = app.table(
  'tracker_task_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => trackerTasks.id, { onDelete: 'cascade' }),
    /** The conversation the instruction went to; null when the send was refused. */
    conversationId: uuid('conversation_id').references(() => conversations.id),
    /** The run opened its conversation. */
    opened: boolean('opened').notNull().default(false),
    /** The message of the conversation that answers the run; null until the work ends. */
    answerSeq: integer('answer_seq'),
    /** Why the send was refused; null when it was sent. */
    refusal: text('refusal'),
    /** In whole milliseconds, the precision a page of runs continues from. */
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /** The last run and the pages of runs, latest first. */
    index('tracker_task_runs_task_idx').on(
      t.taskId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    index('tracker_task_runs_conversation_idx').on(t.conversationId),
    /** A conversation is opened by one run at most. */
    uniqueIndex('tracker_task_runs_opened_idx')
      .on(t.conversationId)
      .where(sql`${t.opened}`),
    foreignKey({
      name: 'tracker_task_runs_answer_fk',
      columns: [t.conversationId, t.answerSeq],
      foreignColumns: [messages.conversationId, messages.seq],
    }),
    check(
      'tracker_task_runs_refusal_check',
      isOneOf(t.refusal, SendRefusalSchema.options),
    ),
    /** A run has either a conversation or a refusal; only one with a conversation opened it or has an answer. */
    check(
      'tracker_task_runs_outcome_check',
      sql`(${t.conversationId} is null) = (${t.refusal} is not null) and (${t.conversationId} is not null or (not ${t.opened} and ${t.answerSeq} is null))`,
    ),
  ],
);
