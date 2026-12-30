import {
  boolean,
  check,
  customType,
  index,
  integer,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import { FileKindSchema } from '@overture-os/contracts';

import { app } from './app';
import { conversations } from './conversations';
import { createdAt, externalText, isOneOf } from './helpers';
import { identityUsers } from './identity-users';

/** `bytea`: `pg` reads and writes it as a `Buffer`. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

/**
 * A conversation file (conversation-files design-server.md, KD-1, Data Model): the bytes of a user's upload or
 * of a file an agent saved. It belongs to the user and is written once: no row is changed, and only its owner deletes one.
 * A history entry refers to it by its summary, so which conversations hold it is read from their entries. A long snapshot
 * of a message is a file too; what it holds decides who sees it.
 */
export const files = app.table(
  'files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    /** The conversation of the agent that saved the file; null for a user's upload. */
    addedBy: uuid('added_by').references(() => conversations.id, {
      onDelete: 'cascade',
    }),
    /** It holds the snapshot of the document the user had open: only the agent reads it. */
    openDocument: boolean('open_document').notNull().default(false),
    /**
     * It holds the snapshot of a mention of this root conversation or of its document: seen while that conversation's
     * project is not closed to the file's owner. No FK: an imported file may name a conversation of another base.
     */
    mentionedRootId: uuid('mentioned_root_id'),
    name: externalText('name').notNull(),
    mediaType: text('media_type').notNull(),
    kind: text('kind').notNull(),
    /** Bytes of `bytes`. */
    size: integer('size').notNull(),
    bytes: bytea('bytes').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    /** The cascade from the user. */
    index('files_owner_idx').on(t.ownerId),
    /** The cascade from the saving agent's conversation. */
    index('files_added_by_idx').on(t.addedBy),
    check('files_kind_check', isOneOf(t.kind, FileKindSchema.options)),
  ],
);
