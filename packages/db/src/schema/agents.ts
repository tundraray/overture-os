import {
  BuiltinKeySchema,
  PluginKeySchema,
  RecordKindSchema,
} from '@overture-os/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { app } from './app';
import { agentVersions } from './agent-versions';
import { createdAt, externalText, isOneOf } from './helpers';
import { identityUsers } from './identity-users';

/**
 * An agent of the catalogue (data-model design-agents.md, KD-1): what changes without a new definition —
 * name, description, owner, audience flags, key, deletion mark — and the pointer to its active version.
 */
export const agents = app.table(
  'agents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** `agent`, `deep_agent`, `skill`, `plugin` or `app`; never changes. */
    kind: text('kind').notNull(),
    /** Null — a system agent, a shipped plugin or a record of one (an exception to the owner rule, design-agents.md). */
    ownerId: uuid('owner_id').references(() => identityUsers.id, {
      onDelete: 'cascade',
    }),
    name: externalText('name').notNull(),
    description: externalText('description').notNull(),
    offerInChat: boolean('offer_in_chat').notNull().default(false),
    /** Key of a default agent (`chat`, `agent`, `deep_agent`) or of a shipped plugin; null for every other record. */
    builtinKey: text('builtin_key'),
    /** The plugin the record belongs to (plugins KD-2); null — not a record of a plugin. */
    pluginId: uuid('plugin_id').references((): AnyPgColumn => agents.id, {
      onDelete: 'cascade',
    }),
    /** The deletion mark (KD-7); a deleted agent answers as a missing one in every read. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** Null inside the transaction that inserts the agent and its first version, and on a draft skill a training wrote until it is activated. */
    activeVersionId: uuid('active_version_id'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /**
     * A name is unique regardless of case and kind among records not deleted, in three groups (plugins KD-2):
     * the personal records of an owner, the records of one plugin and the plugins of the company; built-in records are one more group.
     * A personal record without an active version — a training's draft — holds no name until it is activated.
     */
    uniqueIndex('agents_owner_name_idx')
      .on(t.ownerId, sql`lower(${t.name})`)
      .where(
        sql`${t.ownerId} is not null and ${t.pluginId} is null and ${t.kind} <> 'plugin' and ${t.deletedAt} is null and ${t.activeVersionId} is not null`,
      ),
    uniqueIndex('agents_plugin_member_name_idx')
      .on(t.pluginId, sql`lower(${t.name})`)
      .where(sql`${t.pluginId} is not null and ${t.deletedAt} is null`),
    uniqueIndex('agents_plugin_name_idx')
      .on(sql`lower(${t.name})`)
      .where(sql`${t.kind} = 'plugin' and ${t.deletedAt} is null`),
    uniqueIndex('agents_system_name_idx')
      .on(sql`lower(${t.name})`)
      .where(
        sql`${t.ownerId} is null and ${t.pluginId} is null and ${t.deletedAt} is null`,
      ),
    uniqueIndex('agents_builtin_key_idx').on(t.builtinKey),
    index('agents_plugin_idx').on(t.pluginId),
    /** The pointer names only a version of this agent. */
    foreignKey({
      name: 'agents_active_version_fk',
      columns: [t.id, t.activeVersionId],
      foreignColumns: [agentVersions.agentId, agentVersions.id],
    }).onDelete('restrict'),
    check('agents_kind_check', isOneOf(t.kind, RecordKindSchema.options)),
    check(
      'agents_builtin_key_check',
      sql`${t.builtinKey} is null or (${t.ownerId} is null and case when ${t.kind} = 'plugin' then ${isOneOf(t.builtinKey, PluginKeySchema.options)} else ${isOneOf(t.builtinKey, BuiltinKeySchema.options)} end)`,
    ),
    check(
      'agents_plugin_id_check',
      sql`${t.pluginId} is null or (${t.builtinKey} is null and ${t.kind} <> 'plugin')`,
    ),
    check(
      'agents_deleted_at_check',
      sql`${t.deletedAt} is null or ${t.builtinKey} is null`,
    ),
  ],
);
