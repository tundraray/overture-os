import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  text,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import { DocumentVersionKindSchema } from '@overture-os/contracts';

import { app } from './app';
import { conversations } from './conversations';
import { documents } from './documents';
import { documentTime, externalText, isOneOf, literal } from './helpers';
import { identityUsers } from './identity-users';

/**
 * An immutable version of a notepad document (document-coediting KD-1): rows are never updated, and go only with
 * their document by cascade. Numbers run from 1 without gaps; the document's current version has the greatest one.
 */
export const documentVersions = app.table(
  'document_versions',
  {
    documentId: integer('document_id')
      .notNull()
      .references((): AnyPgColumn => documents.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    kind: text('kind').notNull(),
    text: externalText('text').notNull(),
    createdAt: documentTime('created_at'),
    /**
     * The conversation of the agent that wrote the text; null — a person wrote it. NO ACTION: the author is a
     * conversation of the document's tree, which goes only together with the document, by cascade.
     */
    authorId: uuid('author_id').references(
      (): AnyPgColumn => conversations.id,
      {
        onDelete: 'no action',
      },
    ),
    /** The person who saved, reverted or accepted the version; null — the agent wrote it itself. */
    userId: uuid('user_id').references((): AnyPgColumn => identityUsers.id, {
      onDelete: 'no action',
    }),
    /** The version a `reverted` one brought back; null for every other kind. */
    revertedFrom: integer('reverted_from'),
  },
  (t) => [
    primaryKey({ columns: [t.documentId, t.version] }),
    index('document_versions_author_idx').on(t.authorId),
    index('document_versions_user_idx').on(t.userId),
    check(
      'document_versions_kind_check',
      isOneOf(t.kind, DocumentVersionKindSchema.options),
    ),
    check(
      'document_versions_reverted_from_check',
      sql`(${t.revertedFrom} is null) = (${t.kind} <> ${literal(DocumentVersionKindSchema.enum.reverted)})`,
    ),
  ],
);
