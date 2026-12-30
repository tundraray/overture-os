import { sql } from 'drizzle-orm';
import { check, index, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import {
  SessionSourceSchema,
  type SessionSource,
} from '@overture-os/contracts';

import { app } from './app';
import { createdAt, isOneOf, literal } from './helpers';
import { identityUsers } from './identity-users';

/** Session of a user; its limits are computed from the settings, not stored (KD-2). */
export const identitySessions = app.table(
  'identity_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: text('source').$type<SessionSource>().notNull(),
    /** The installation of the desktop app that opened the session; null for a session of the web. */
    installationId: uuid('installation_id'),
    /** SHA-256 of the session token; the token itself is never stored. */
    tokenHash: text('token_hash')
      .notNull()
      .unique('identity_sessions_token_hash_key'),
    userId: uuid('user_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Why the session was ended (`account_disabled`, DC-9); null while it is live. */
    endedReason: text('ended_reason'),
  },
  (t) => [
    index('identity_sessions_user_idx').on(t.userId),
    check(
      'identity_sessions_source_check',
      isOneOf(t.source, SessionSourceSchema.options),
    ),
    check(
      'identity_sessions_installation_check',
      sql`(${t.installationId} is not null) = (${t.source} = ${literal(SessionSourceSchema.enum.desktop)})`,
    ),
  ],
);
