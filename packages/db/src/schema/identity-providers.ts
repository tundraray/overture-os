import { boolean, check, integer, text, uuid } from 'drizzle-orm/pg-core';

import { ProviderTypeSchema } from '@overture-os/contracts';

import { app } from './app';
import { createdAt, externalJsonb, externalText, isOneOf } from './helpers';

export const identityProviders = app.table(
  'identity_providers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Never changes after creation. */
    type: text('type').notNull(),
    name: externalText('name').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    /** Grows with every change of the provider. */
    version: integer('version').notNull().default(1),
    /** Settings of the type, the client secret included as is (KD-7). */
    options: externalJsonb('options').notNull().default({}),
    /** Orders the providers. */
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'identity_providers_type_check',
      isOneOf(t.type, ProviderTypeSchema.options),
    ),
  ],
);
