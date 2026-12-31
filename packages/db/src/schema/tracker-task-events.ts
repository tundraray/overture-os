import { sql } from 'drizzle-orm';
import { check, index, text, uuid } from 'drizzle-orm/pg-core';

import { ActivityStatusSchema } from '@overture-os/contracts';

import { app } from './app';
import { createdAt, externalText, isOneOf } from './helpers';
import { trackerTasks } from './tracker-tasks';

/** The progress entries of the assistant's activities. A row never changes after its insert. */
export const trackerTaskEvents = app.table(
  'tracker_task_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => trackerTasks.id, { onDelete: 'cascade' }),
    text: externalText('text').notNull(),
    /** The status the entry changed the activity to; null when it changed none. */
    status: text('status'),
    /** The addresses of the records the entry is about. */
    links: externalText('links')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
  },
  (t) => [
    /** The entries of an activity by time. */
    index('tracker_task_events_task_idx').on(t.taskId, t.createdAt),
    check(
      'tracker_task_events_status_check',
      isOneOf(t.status, ActivityStatusSchema.options),
    ),
  ],
);
