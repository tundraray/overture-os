import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { app } from './app';
import { conversations } from './conversations';
import { documentVersions } from './document-versions';
import { documentTime, externalText } from './helpers';

/** A time of a document row in milliseconds that may be empty (the pending proposal's). */
const optionalDocumentTime = (name: string) =>
  timestamp(name, { withTimezone: true, precision: 3 });

/**
 * A notepad document (self-learning design-notepad.md KD-1): it belongs to a conversation of the tree. Its text
 * lives only in its immutable versions; the row points to the current one (document-coediting KD-1). `updated_at`
 * moves with every write of the row: lists sort by it and an agent's write checks it (KD-4). After the user's
 * first edit an agent's write lands in the one pending proposal on the row (KD-3): its text, its last author, the time
 * of its last change and its base — the version that was current when it appeared. All four are set or all empty.
 */
export const documents = app.table(
  'documents',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    title: externalText('title').notNull(),
    description: externalText('description').notNull(),
    report: boolean('report').notNull(),
    /** Null only inside the transaction that inserts the document and its version 1. */
    currentVersion: integer('current_version'),
    proposalText: externalText('proposal_text'),
    /**
     * The conversation of the agent that changed the proposal last. NO ACTION: it is a conversation of the document's
     * tree, which goes only together with the document, by cascade.
     */
    proposalAuthorId: uuid('proposal_author_id').references(
      (): AnyPgColumn => conversations.id,
      { onDelete: 'no action' },
    ),
    proposalAt: optionalDocumentTime('proposal_at'),
    proposalBase: integer('proposal_base'),
    createdAt: documentTime('created_at'),
    updatedAt: documentTime('updated_at'),
  },
  (t) => [
    index('documents_conversation_idx').on(t.conversationId),
    index('documents_proposal_author_idx').on(t.proposalAuthorId),
    check(
      'documents_proposal_check',
      sql`num_nulls(${t.proposalText}, ${t.proposalAuthorId}, ${t.proposalAt}, ${t.proposalBase}) in (0, 4)`,
    ),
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
