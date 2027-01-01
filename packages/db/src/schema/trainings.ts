import { index, uuid } from 'drizzle-orm/pg-core';

import type { Activation, TestRunPlan } from '@overture-os/contracts';

import { agents } from './agents';
import { app } from './app';
import { conversations } from './conversations';
import { externalJsonb, externalText } from './helpers';

/**
 * One training of one agent. The id is its `trainer` task and that task's conversation: a root when it trains an
 * existing agent, or the sub-agent of a chat that creates a new one; who started it and when are theirs.
 */
export const trainings = app.table(
  'trainings',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    /** Empty only before the trainer creates its new agent. */
    agentId: uuid('agent_id').references(() => agents.id, {
      onDelete: 'cascade',
    }),
    /** The user's goal; null — none was given. */
    goal: externalText('goal'),
    /** What the chat asked the trainer to create; set — the row is a test run. */
    description: externalText('description'),
    /** The plan of a test run the user confirmed, with its tests; null before it. */
    plan: externalJsonb('plan').$type<TestRunPlan>(),
    /** The versions the training switched on, oldest first. Their ids have no foreign key: a version goes only with its agent, which takes the row with it. */
    activations: externalJsonb('activations')
      .$type<Activation[]>()
      .notNull()
      .default([]),
  },
  (t) => [index('trainings_agent_idx').on(t.agentId)],
);
