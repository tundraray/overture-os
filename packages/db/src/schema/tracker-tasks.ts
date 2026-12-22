import {
  TrackerTaskPrioritySchema,
  TrackerTaskStatusSchema,
} from '@overture-os/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  date,
  index,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { app } from './app';
import { createdAt, externalText, isOneOf } from './helpers';
import { identityUsers } from './identity-users';

/**
 * A user's own task (task-tracker design-server.md, Data Model): title, description and status. Goes with
 * the user by cascade; a delete is physical and takes the task's links and feed with it (KD-7). Priority, due
 * date, labels and the parent task are tracker-extras design-server.md, Data Model.
 */
export const trackerTasks = app.table(
  'tracker_tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    title: externalText('title').notNull(),
    description: externalText('description').notNull().default(''),
    status: text('status').notNull(),
    priority: text('priority')
      .notNull()
      .default(TrackerTaskPrioritySchema.enum.none),
    /** A calendar day, read as the string `YYYY-MM-DD`; null — no due date. */
    dueDate: date('due_date'),
    /** Normalized by the contract's label schema, in the order they were added. */
    labels: externalText('labels')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** The task this one is a subtask of; set only at creation, null for a top-level task. */
    parentId: uuid('parent_id').references((): AnyPgColumn => trackerTasks.id, {
      onDelete: 'cascade',
    }),
    createdAt: createdAt(),
    /** The last change: an edit, a status, a comment, a delegation or a report. */
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /** The owner's list, recently changed first. */
    index('tracker_tasks_owner_updated_idx').on(
      t.ownerId,
      t.updatedAt.desc(),
      t.id.desc(),
    ),
    /** The subtask counts and the cascade of a delete. */
    index('tracker_tasks_parent_idx').on(t.parentId),
    check(
      'tracker_tasks_status_check',
      isOneOf(t.status, TrackerTaskStatusSchema.options),
    ),
    check(
      'tracker_tasks_priority_check',
      isOneOf(t.priority, TrackerTaskPrioritySchema.options),
    ),
  ],
);
