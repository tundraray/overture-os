import { check, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { SettingsKeySchema } from '@overture-os/contracts';

import { app } from './app';
import { externalJsonb, isOneOf } from './helpers';
import { identityUsers } from './identity-users';

/**
 * One row per group of settings (data-model design-schema.md KD-3): the value is checked by its key's schema in
 * `@overture-os/contracts`, the migration of built-in rows creates every key's row with its defaults.
 */
export const settings = app.table(
  'settings',
  {
    key: text('key').primaryKey(),
    value: externalJsonb('value').notNull(),
    /** Null while the defaults of the migration stand. */
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    /** The administrator of the last change; null while the defaults stand. */
    updatedBy: uuid('updated_by').references(() => identityUsers.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    check('settings_key_check', isOneOf(t.key, SettingsKeySchema.options)),
  ],
);
