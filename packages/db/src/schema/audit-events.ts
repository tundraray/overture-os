import { text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { app } from './app';
import { externalJsonb, externalText } from './helpers';

export const auditEvents = app.table('audit_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  /** User id or `system`. */
  actor: externalText('actor').notNull(),
  objectType: text('object_type'),
  objectId: externalText('object_id'),
  /** Secrets and passwords are already masked by `AuditLog`. */
  before: externalJsonb('before'),
  after: externalJsonb('after'),
  outcome: text('outcome').notNull(),
  reason: externalText('reason'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});
