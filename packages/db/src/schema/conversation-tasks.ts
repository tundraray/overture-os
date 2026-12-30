import {
  check,
  integer,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { SessionTaskStatusSchema } from '@overture-os/contracts';

import { app } from './app';
import { conversations } from './conversations';
import { createdAt, externalText, isOneOf } from './helpers';

/**
 * The task list of a session (deep-agents/design-task-list.md, KD-1, Data Model): one row per task, keyed by
 * the session and the task's number, which `conversations.last_task_number` gives and never gives again.
 * Written in the step transaction with the `tool_result` that
 * changed it; deleting the session deletes its tasks.
 */
export const conversationTasks = app.table(
  'conversation_tasks',
  {
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    subject: externalText('subject').notNull(),
    description: externalText('description').notNull(),
    progressLabel: externalText('progress_label'),
    status: text('status')
      .notNull()
      .default(SessionTaskStatusSchema.enum.pending),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.number] }),
    check(
      'conversation_tasks_status_check',
      isOneOf(t.status, SessionTaskStatusSchema.options),
    ),
  ],
);
