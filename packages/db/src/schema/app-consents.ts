import { integer, primaryKey, uuid } from 'drizzle-orm/pg-core';

import { agents } from './agents';
import { app } from './app';
import { createdAt } from './helpers';
import { identityUsers } from './identity-users';

/**
 * A viewer's consent to run an app he does not own, given to one version of it: a new version is a new key, so the
 * consent does not carry over. Rows are only added; the key serves the check, so there is no id and no index.
 */
export const appConsents = app.table(
  'app_consents',
  {
    viewerId: uuid('viewer_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    appId: uuid('app_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.viewerId, t.appId, t.version] })],
);
