import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  timestamp,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import { app } from './app';
import { documents } from './documents';
import { createdAt, externalText } from './helpers';
import { identityUsers } from './identity-users';

/**
 * A person's comment on a phrase of a document, or a reply to a comment (`parent_id` set). A comment keeps the quote,
 * the visible text around it and its start in that text; a reply has none of these.
 */
export const documentComments = app.table(
  'document_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: integer('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id').references(
      (): AnyPgColumn => documentComments.id,
      { onDelete: 'cascade' },
    ),
    authorId: uuid('author_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'no action' }),
    /** Null — the comment is deleted, its replies stay. */
    text: externalText('text'),
    quote: externalText('quote'),
    before: externalText('before'),
    after: externalText('after'),
    position: integer('position'),
    createdAt: createdAt(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    /** When the document's owner handed the comment to the agent; once at most. */
    handedAt: timestamp('handed_at', { withTimezone: true }),
  },
  (t) => [
    index('document_comments_document_idx').on(t.documentId),
    index('document_comments_parent_idx').on(t.parentId),
    index('document_comments_author_idx').on(t.authorId),
    check(
      'document_comments_kind_check',
      sql`case when ${t.parentId} is null then num_nulls(${t.quote}, ${t.before}, ${t.after}, ${t.position}) = 0 else num_nonnulls(${t.quote}, ${t.before}, ${t.after}, ${t.position}, ${t.resolvedAt}, ${t.handedAt}) = 0 and ${t.text} is not null end`,
    ),
  ],
);
