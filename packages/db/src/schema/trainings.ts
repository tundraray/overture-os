import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  numeric,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import type {
  Attempt,
  BaseReplay,
  RoundEnd,
  TestRunPlan,
  TestRunTest,
} from '@overture-os/contracts';

import { agentVersions } from './agent-versions';
import { agents } from './agents';
import { app } from './app';
import { conversations } from './conversations';
import { externalJsonb, externalText } from './helpers';
import { identityUsers } from './identity-users';

/**
 * One training of one agent (self-learning design-training.md, KD-6, Data Model). The id is its `trainer` task
 * and that task's conversation: a training's root, or the sub-agent of a chat in a test run; who started it and when are theirs. Conversation and
 * version ids in its lists have no foreign key — the ADR-0024 exception for slot lists: conversations are never deleted
 * physically, and a version goes only with its agent, which takes the row with it.
 */
export const trainings = app.table(
  'trainings',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** Empty only in a test run before its agent is created (design-test-run.md, Data Model). */
    agentId: uuid('agent_id').references(() => agents.id, {
      onDelete: 'cascade',
    }),
    baseVersionId: uuid('base_version_id').references(() => agentVersions.id, {
      onDelete: 'cascade',
    }),
    capUsd: numeric('cap_usd', {
      precision: 18,
      scale: 9,
      mode: 'number',
    }).notNull(),
    /** When the budget stopped the training at its cap; null — it did not. */
    cappedAt: timestamp('capped_at', { withTimezone: true }),
    /** The number of a training's latest round, from 1; `retrain` adds one, a test run never changes it (KD-4). */
    round: integer('round').notNull().default(1),
    /** The start of the latest round: the row's insert, then the commit of each `retrain` (KD-4). */
    roundStartedAt: timestamp('round_started_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** The user's goal of the latest round; null — none was given. */
    goal: externalText('goal'),
    /** The tasks of the latest round in order with the base's replays; each round writes it anew. */
    baseReplays: externalJsonb('base_replays')
      .$type<BaseReplay[]>()
      .notNull()
      .default([]),
    /** The attempts of every round in order; only the trainer's steps and the proposal write them. */
    attempts: externalJsonb('attempts')
      .$type<Attempt[]>()
      .notNull()
      .default([]),
    /** How each round ended, round k at position k − 1; null while the round has no end. */
    roundEnds: externalJsonb('round_ends')
      .$type<(RoundEnd | null)[]>()
      .notNull()
      .default([]),
    /** The latest activation of a test run's version; a training writes it into the attempt instead. */
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    activatedBy: uuid('activated_by').references(() => identityUsers.id, {
      onDelete: 'set null',
    }),
    /** What the chat asked the trainer for; set — the row is a test run. */
    description: externalText('description'),
    /** A test run's tests, up to 5 in order; a training's list is empty. */
    tests: externalJsonb('tests').$type<TestRunTest[]>().notNull().default([]),
    /** The plan of a test run the user confirmed (design-trainer-dialog.md, KD-3); null before it. */
    plan: externalJsonb('plan').$type<TestRunPlan>(),
    /** The existing agent the user took instead of a new one (KD-5); set — the test run is over. */
    takenAgentId: uuid('taken_agent_id').references(() => agents.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    check(
      'trainings_agent_check',
      sql`(${t.agentId} is null) = (${t.baseVersionId} is null)`,
    ),
    index('trainings_agent_idx').on(t.agentId),
    index('trainings_base_version_idx').on(t.baseVersionId),
    index('trainings_activated_by_idx').on(t.activatedBy),
    index('trainings_taken_agent_idx').on(t.takenAgentId),
  ],
);
