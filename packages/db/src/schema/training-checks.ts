import { index, uuid } from 'drizzle-orm/pg-core';

import type { CheckTask } from '@overture-os/contracts';

import { agentVersions } from './agent-versions';
import { app } from './app';
import { conversations } from './conversations';
import { createdAt, externalJsonb } from './helpers';
import { trainings } from './trainings';

/**
 * One check of a training: versions of its agent run on tasks and assessed by judges. The id is its `training_check`
 * task and that task's conversation; whether it still runs is the task's status. The ids in its lists have no foreign
 * key: conversations are never deleted physically, and a version goes only with its agent, which takes the row with it.
 */
export const trainingChecks = app.table(
  'training_checks',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    trainingId: uuid('training_id')
      .notNull()
      .references(() => trainings.id, { onDelete: 'cascade' }),
    /** The ids of the checked versions in order. */
    versions: externalJsonb('versions').$type<string[]>().notNull(),
    /** The version they are compared with; null — none. */
    comparedVersionId: uuid('compared_version_id').references(
      () => agentVersions.id,
      { onDelete: 'cascade' },
    ),
    /** The tasks with their criteria, runs, numbers and assessments; only the steps of the check write them. */
    tasks: externalJsonb('tasks').$type<CheckTask[]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('training_checks_training_idx').on(t.trainingId),
    index('training_checks_compared_version_idx').on(t.comparedVersionId),
  ],
);
