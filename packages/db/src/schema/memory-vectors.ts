import {
  foreignKey,
  index,
  integer,
  real,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import { app } from './app';
import { memoryVersions } from './memory-versions';
import { models } from './models';

/**
 * The vector of a memory record for memory search, kept in Postgres: at most one per record, computed for one
 * version of the record by one embedding model. Derived data: a search writes it, and it goes with its record's
 * version or its model by cascade.
 */
export const memoryVectors = app.table(
  'memory_vectors',
  {
    memoryId: uuid('memory_id').primaryKey(),
    /** The version of the record the vector was computed for. */
    version: integer('version').notNull(),
    model: text('model')
      .notNull()
      .references(() => models.id, { onDelete: 'cascade' }),
    /** As long as the model's dimension; the embeddings service gives unit vectors. */
    embedding: real('embedding').array().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'memory_vectors_version_fk',
      columns: [t.memoryId, t.version],
      foreignColumns: [memoryVersions.memoryId, memoryVersions.version],
    }).onDelete('cascade'),
    /** The cascade from a model. */
    index('memory_vectors_model_idx').on(t.model),
  ],
);
