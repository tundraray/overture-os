import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import {
  ActivityStatusSchema,
  TrackerAccessSchema,
  TrackerTaskPrioritySchema,
  TrackerTaskStatusSchema,
} from '@overture-os/contracts';

import { agents } from './agents';
import { app } from './app';
import { conversations } from './conversations';
import { createdAt, externalJsonb, externalText, isOneOf } from './helpers';
import { identityUsers } from './identity-users';

/** Every status a stored row may have. */
export const STORED_STATUSES = [
  ...new Set([
    ...TrackerTaskStatusSchema.options,
    ...ActivityStatusSchema.options,
  ]),
];

/**
 * A task of a user: its title and what it asks an agent to do. Goes with the user by cascade; a delete is physical and
 * takes the task's runs with it.
 *
 * An activity of the assistant is a row too, told apart by `led_by`: its goal is the description, it alone has a status
 * and its feed holds `progress` entries.
 *
 * The instruction, the agent, the time and the conversation say what a run sends, when and where. The rule is checked by
 * `TrackerRuleSchema` of `@overture-os/contracts`, which the service parses. The conversation key has no cascade: a
 * conversation is deleted by a mark.
 */
export const trackerTasks = app.table(
  'tracker_tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    /** Whose work the row is: a task of the user or an activity of the assistant. */
    ledBy: text('led_by', { enum: ['user', 'assistant'] })
      .notNull()
      .default('user'),
    title: externalText('title').notNull(),
    description: externalText('description').notNull().default(''),
    /** Of an activity; null for a task of the user, whose state is computed. */
    status: text('status'),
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
    /** What a run sends to the agent; the goal of an activity. */
    instruction: externalText('instruction').notNull().default(''),
    /** The library agent of the chip; null — the chat agent. An agent is deleted by a mark too. */
    agentId: uuid('agent_id').references(() => agents.id, {
      onDelete: 'cascade',
    }),
    /** When it runs, in local time of `time_zone`; null for a task without a time. */
    rule: externalJsonb('rule'),
    timeZone: text('time_zone'),
    /** The moment the rule was saved, which `every_hours` terms count from. */
    ruleSetAt: timestamp('rule_set_at', { withTimezone: true }),
    /** The last day of the repeats, inclusive, as the string `YYYY-MM-DD`; null — no end. */
    endsOn: date('ends_on'),
    /** The term the pass waits for; null while paused and when no run is ahead. */
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    paused: boolean('paused').notNull().default(false),
    /** The conversation the runs answer in; null until the first run opens it and with `new_chat_per_run`. */
    conversationId: uuid('conversation_id').references(() => conversations.id),
    newChatPerRun: boolean('new_chat_per_run').notNull().default(false),
    /** What a run does without a person. */
    access: text('access').notNull().default(TrackerAccessSchema.enum.read),
    createdAt: createdAt(),
    /** The last change: an edit, a run, an answer or an entry of an activity. */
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
    index('tracker_tasks_agent_idx').on(t.agentId),
    index('tracker_tasks_conversation_idx').on(t.conversationId),
    /** The pass's read of due terms, earliest first. */
    index('tracker_tasks_due_idx')
      .on(t.nextRunAt)
      .where(sql`${t.nextRunAt} is not null`),
    check('tracker_tasks_status_check', isOneOf(t.status, STORED_STATUSES)),
    check(
      'tracker_tasks_priority_check',
      isOneOf(t.priority, TrackerTaskPrioritySchema.options),
    ),
    check(
      'tracker_tasks_access_check',
      isOneOf(t.access, TrackerAccessSchema.options),
    ),
    /** The rule, its zone and the moment it was saved are set together. */
    check(
      'tracker_tasks_rule_check',
      sql`num_nulls(${t.rule}, ${t.timeZone}, ${t.ruleSetAt}) in (0, 3)`,
    ),
    check(
      'tracker_tasks_next_run_check',
      sql`${t.nextRunAt} is null or (${t.rule} is not null and not ${t.paused})`,
    ),
    check(
      'tracker_tasks_new_chat_check',
      sql`not ${t.newChatPerRun} or ${t.conversationId} is null`,
    ),
  ],
);
