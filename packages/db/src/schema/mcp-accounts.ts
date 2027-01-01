import { sql } from 'drizzle-orm';
import {
  check,
  index,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { app } from './app';
import { isOneOf } from './helpers';
import { identityUsers } from './identity-users';
import { mcpServers } from './mcp-servers';

/** The warning before a connection's known end: still ahead, or its moment has passed. */
export const ExpiryWarning = { planned: 'planned', passed: 'passed' } as const;
export type ExpiryWarning = (typeof ExpiryWarning)[keyof typeof ExpiryWarning];

/**
 * A user's connection to a server; deleting the server deletes it. Without an access token the connection has
 * ended: there is no refresh token either, and `expires_at` is the time of its end.
 */
export const mcpAccounts = app.table(
  'mcp_accounts',
  {
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => identityUsers.id, { onDelete: 'cascade' }),
    server: text('server')
      .notNull()
      .references(() => mcpServers.name, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** Null when there is nothing to warn about: no known end, or a short connection. */
    expiryWarning: text('expiry_warning').$type<ExpiryWarning>(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerId, t.server] }),
    /** Connections that end at a known time, earliest first. */
    index('mcp_accounts_due_idx')
      .on(t.expiresAt)
      .where(sql`${t.accessToken} is not null and ${t.refreshToken} is null`),
    check(
      'mcp_accounts_expiry_warning_check',
      isOneOf(t.expiryWarning, Object.values(ExpiryWarning)),
    ),
  ],
);
