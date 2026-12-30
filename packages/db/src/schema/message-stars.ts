import { foreignKey, integer, primaryKey, uuid } from 'drizzle-orm/pg-core';

import { app } from './app';
import { createdAt } from './helpers';
import { messages } from './messages';

/**
 * A star of a user on a message of theirs (composer-context design-server.md, Data Model, KD-4): one row per
 * starred `task` or `user_message` entry, keyed by the entry and going with it by cascade. The owner is the
 * conversation's; a fork copies no star. The primary key is the key of the reference and serves as its index.
 */
export const messageStars = app.table(
  'message_stars',
  {
    conversationId: uuid('conversation_id').notNull(),
    seq: integer('seq').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.seq] }),
    foreignKey({
      name: 'message_stars_message_fk',
      columns: [t.conversationId, t.seq],
      foreignColumns: [messages.conversationId, messages.seq],
    }).onDelete('cascade'),
  ],
);
