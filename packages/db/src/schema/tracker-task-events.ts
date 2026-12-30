import { sql } from 'drizzle-orm';
import { check, index, text, uuid } from 'drizzle-orm/pg-core';

import {
  TrackerAuthorSchema,
  TrackerEventKindSchema,
} from '@overture-os/contracts';

import { app } from './app';
import { conversations } from './conversations';
import { createdAt, externalText, isOneOf, literal } from './helpers';
import { STORED_STATUSES, trackerTasks } from './tracker-tasks';

const { comment, status, progress } = TrackerEventKindSchema.enum;

/**
 * The comments and status changes of a task (task-tracker design-server.md, Data Model) and the progress entries of an
 * activity: the only feed entries nothing else holds. A row never changes after its insert (rule 3). The conversation is the one an agent's entry
 * came from or a user's comment was sent to; nulled when its row goes.
 */
export const trackerTaskEvents = app.table(
  'tracker_task_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => trackerTasks.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    author: externalText('author').notNull(),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    /** The text of a comment or a progress entry; null on a status change. */
    text: externalText('text'),
    /** The status set; null on a comment and on a progress entry that changed none. */
    status: text('status'),
    /** The addresses of the records a progress entry is about. */
    links: externalText('links')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
  },
  (t) => [
    /** The task's feed by time. */
    index('tracker_task_events_task_idx').on(t.taskId, t.createdAt),
    index('tracker_task_events_conversation_idx').on(t.conversationId),
    check(
      'tracker_task_events_kind_check',
      isOneOf(t.kind, TrackerEventKindSchema.options),
    ),
    check(
      'tracker_task_events_author_check',
      isOneOf(t.author, TrackerAuthorSchema.options),
    ),
    check(
      'tracker_task_events_status_check',
      isOneOf(t.status, STORED_STATUSES),
    ),
    /** A comment has only its text, a status change only its status, a progress entry its text and maybe a status. */
    check(
      'tracker_task_events_content_check',
      sql`case ${t.kind} when ${literal(comment)} then ${t.text} is not null and ${t.status} is null when ${literal(status)} then ${t.text} is null and ${t.status} is not null when ${literal(progress)} then ${t.text} is not null end`,
    ),
  ],
);
