import {
  boolean,
  foreignKey,
  index,
  integer,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { app } from './app';
import { conversations } from './conversations';
import { documentVersions } from './document-versions';
import { documentTime } from './helpers';

/**
 * A notepad document (self-learning design-notepad.md KD-1): it belongs to a conversation of the tree. Its text
 * lives only in its immutable versions; the row points to the current one (document-coediting KD-1). `updated_at`
 * moves with every write of the row: lists sort by it and an agent's write checks it (KD-4).
 */
export const documents = app.table(
  'documents',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    report: boolean('report').notNull(),
    /** Null only inside the transaction that inserts the document and its version 1. */
    currentVersion: integer('current_version'),
    createdAt: documentTime('created_at'),
    updatedAt: documentTime('updated_at'),
  },
  (t) => [
    index('documents_conversation_idx').on(t.conversationId),
    /**
     * The pointer names only a version of this document. NO ACTION, not restrict: it is checked at the end of the
     * statement, so deleting the document takes the versions it points to with it by cascade.
     */
    foreignKey({
      name: 'documents_current_version_fk',
      columns: [t.id, t.currentVersion],
      foreignColumns: [documentVersions.documentId, documentVersions.version],
    }),
  ],
);
