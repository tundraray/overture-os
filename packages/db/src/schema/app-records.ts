import { index, timestamp, uuid } from 'drizzle-orm/pg-core';

import { agents } from './agents';
import { app } from './app';
import { createdAt, externalJsonb, externalText } from './helpers';

/**
 * A record of an app's store: a JSON object in a named collection of the app,
 * shared by everyone who opens it. A collection is not declared: its first record creates it. A deleted app hides
 * its records by its own deletion mark; the cascade is kept for a future purge.
 */
export const appRecords = app.table(
  'app_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    appId: uuid('app_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    collection: externalText('collection').notNull(),
    /** The record's data without the server's fields. */
    data: externalJsonb('data').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /** The read of one collection of an app. */
    index('app_records_app_collection_idx').on(t.appId, t.collection),
  ],
);
