import { sql } from 'drizzle-orm';
import { check, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { app } from './app';
import { createdAt } from './helpers';
import { identityProviders } from './identity-providers';
import { identityUsers } from './identity-users';

/** A provider callback and a desktop authorization use disjoint sets of fields. */
export const identityLoginRequests = app.table(
  'identity_login_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    state: text('state').unique('identity_login_requests_state_key'),
    providerId: uuid('provider_id').references(() => identityProviders.id, {
      onDelete: 'cascade',
    }),
    nonce: text('nonce'),
    codeVerifier: text('code_verifier'),
    next: text('next'),
    codeHash: text('code_hash').unique('identity_login_requests_code_hash_key'),
    userId: uuid('user_id').references(() => identityUsers.id, {
      onDelete: 'cascade',
    }),
    redirectUri: text('redirect_uri'),
    challenge: text('challenge'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => {
    const provider = sql`row(${t.state}, ${t.providerId}, ${t.nonce}, ${t.codeVerifier}, ${t.next})`;
    const desktop = sql`row(${t.codeHash}, ${t.userId}, ${t.redirectUri}, ${t.challenge})`;
    return [
      check(
        'identity_login_requests_fields_check',
        sql`(${provider} is not null and ${desktop} is null) or (${provider} is null and ${desktop} is not null)`,
      ),
    ];
  },
);
