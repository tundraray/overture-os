import {
  index,
  integer,
  unique,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import type { Hypothesis } from '@overture-os/contracts';

import { agents } from './agents';
import { app } from './app';
import { createdAt, externalJsonb } from './helpers';
import { identityUsers } from './identity-users';
import { trainings } from './trainings';

/**
 * An immutable definition of an agent: rows are never updated
 * or deleted. `content` is in the form of the agent's kind, checked by the kind's schema in
 * `@overture-os/contracts`.
 */
export const agentVersions = app.table(
  'agent_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agentId: uuid('agent_id')
      .notNull()
      .references((): AnyPgColumn => agents.id, { onDelete: 'cascade' }),
    /** Next after the greatest number of the agent's versions. */
    number: integer('number').notNull(),
    content: externalJsonb('content').notNull(),
    /** The user who saved it; null — not a person (the built-in rows migration). */
    authorId: uuid('author_id').references(() => identityUsers.id, {
      onDelete: 'set null',
    }),
    /** The training that proposed it. */
    trainingId: uuid('training_id').references(
      (): AnyPgColumn => trainings.id,
      { onDelete: 'set null' },
    ),
    /** The version a training built it on; null for other versions. */
    baseVersionId: uuid('base_version_id').references(
      (): AnyPgColumn => agentVersions.id,
      { onDelete: 'set null' },
    ),
    /** Why its training proposed it; null for other versions. */
    hypothesis: externalJsonb('hypothesis').$type<Hypothesis>(),
    createdAt: createdAt(),
  },
  (t) => [
    index('agent_versions_training_idx').on(t.trainingId),
    index('agent_versions_base_version_idx').on(t.baseVersionId),
    unique('agent_versions_agent_number_key').on(t.agentId, t.number),
    /** The target of the agent's pointer, so it names only its own version. */
    unique('agent_versions_agent_id_key').on(t.agentId, t.id),
  ],
);
