import { primaryKey, uuid } from 'drizzle-orm/pg-core';
import { app } from './app';
import { agents } from './agents';
import { createdAt } from './helpers';
import { identityUsers } from './identity-users';

/** An employee turned a plugin on for themselves (plugins KD-5); turning it off deletes the row. */
export const pluginEnablements = app.table(
  'plugin_enablements',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    /** A record of kind `plugin`; the kind is kept by the service. */
    pluginId: uuid('plugin_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.pluginId] })],
);
