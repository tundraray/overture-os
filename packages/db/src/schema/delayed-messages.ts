import { sql } from 'drizzle-orm';
import { check, index, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import {
  SendRefusalSchema,
  type DelayedMessageContent,
} from '@overture-os/contracts';

import { app } from './app';
import { conversations } from './conversations';
import { createdAt, externalJsonb, isOneOf } from './helpers';
import { identityUsers } from './identity-users';

/** A delayed message with the computer it was written on; `null` — the web. */
export type StoredDelayedMessage = DelayedMessageContent & {
  readonly installationId: string | null;
};

/**
 * A message a user delayed to a term (composer-context design-server.md, Data Model, KD-6): the conversation,
 * the term and the message as composed (`DelayedMessageContentSchema` of `@overture-os/contracts`, parsed by the
 * service). `refusal` — `null` while it waits, otherwise the reason its send was refused (KD-7). The row goes when
 * its message is sent or the user deletes it, and with the conversation and the user by cascade.
 */
export const delayedMessages = app.table(
  'delayed_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    sendAt: timestamp('send_at', { withTimezone: true }).notNull(),
    message: externalJsonb('message').$type<StoredDelayedMessage>().notNull(),
    refusal: text('refusal'),
    createdAt: createdAt(),
  },
  (t) => [
    index('delayed_messages_conversation_idx').on(t.conversationId),
    index('delayed_messages_owner_idx').on(t.ownerId),
    /** The pass's read of due rows, earliest first: only rows without a refusal wait for their term. */
    index('delayed_messages_due_idx')
      .on(t.sendAt, t.createdAt)
      .where(sql`${t.refusal} is null`),
    check(
      'delayed_messages_refusal_check',
      isOneOf(t.refusal, SendRefusalSchema.options),
    ),
  ],
);
