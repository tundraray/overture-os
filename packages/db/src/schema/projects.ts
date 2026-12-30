import { index, uuid } from 'drizzle-orm/pg-core';

import { app } from './app';
import { createdAt, externalText } from './helpers';
import { identityUsers } from './identity-users';

/**
 * A project: a named group of root conversations. Its owner sees it, and so does everyone he opened it to through
 * `agent_shares`.
 */
export const projects = app.table(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'restrict' }),
    name: externalText('name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('projects_owner_idx').on(t.ownerId)],
);
