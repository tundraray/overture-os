import { type Language, LanguageSchema } from '@overture-os/contracts';
import {
  check,
  index,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { app } from './app';
import { isOneOf } from './helpers';
import { identityUsers } from './identity-users';

/**
 * A browser's push subscription (attention-push design-server.md, Data Model, KD-2): one row per browser, the
 * endpoint unique, so one browser belongs to at most one employee; a write of the endpoint by another employee
 * moves the row to them. Goes with the employee by cascade; not tied to a sign-in session.
 */
export const pushSubscriptions = app.table(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    /** The push service's address of this browser; whoever knows it and the keys can send to it. */
    endpoint: text('endpoint').notNull(),
    /** The browser's encryption keys of `PushSubscription.toJSON()`. */
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    /** The interface language of the tab that last wrote the subscription; the language of the push texts. */
    language: text('language').$type<Language>().notNull(),
    /** The time of the last write. */
    writtenAt: timestamp('written_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('push_subscriptions_endpoint_key').on(t.endpoint),
    index('push_subscriptions_user_idx').on(t.userId),
    check(
      'push_subscriptions_language_check',
      isOneOf(t.language, LanguageSchema.options),
    ),
  ],
);
