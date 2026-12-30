import { index, integer, uuid } from 'drizzle-orm/pg-core';

import { app } from './app';
import { createdAt, externalText } from './helpers';
import { identityUsers } from './identity-users';

/**
 * A user's section of his conversation list (history-organisation design-server.md, KD-2; owner-ordered-list.md):
 * a name and a place in his own order. Read by `position`, then by creation time; a new one goes last. A
 * conversation refers to it from `conversations.section_id`, which a delete of the section sets to null.
 */
export const conversationSections = app.table(
  'conversation_sections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    name: externalText('name').notNull(),
    /** The place in the owner's order; the order route rewrites every section of the owner. */
    position: integer('position').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('conversation_sections_owner_idx').on(
      t.ownerId,
      t.position,
      t.createdAt,
    ),
  ],
);
