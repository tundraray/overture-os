import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { ItemLevelSchema, type ItemLevel } from '@overture-os/contracts';

import { agents } from './agents';
import { app } from './app';
import { documents } from './documents';
import { files } from './files';
import { createdAt, isOneOf, literal } from './helpers';
import { identityRoles } from './identity-roles';
import { identityUsers } from './identity-users';
import { projects } from './projects';

const { view } = ItemLevelSchema.enum;

/**
 * A holder of one shared subject — an agent of any kind, a document, a file or a project: exactly one of a role, a
 * user or everyone. Only a document is shared above the level `view`.
 */
export const agentShares = app.table(
  'agent_shares',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agentId: uuid('agent_id').references(() => agents.id, {
      onDelete: 'cascade',
    }),
    documentId: integer('document_id').references(() => documents.id, {
      onDelete: 'cascade',
    }),
    fileId: uuid('file_id').references(() => files.id, {
      onDelete: 'cascade',
    }),
    projectId: uuid('project_id').references(() => projects.id, {
      onDelete: 'cascade',
    }),
    roleId: uuid('role_id').references(() => identityRoles.id, {
      onDelete: 'cascade',
    }),
    userId: uuid('user_id').references(() => identityUsers.id, {
      onDelete: 'cascade',
    }),
    everyone: boolean('everyone').notNull().default(false),
    level: text('level').$type<ItemLevel>().notNull().default(view),
    createdAt: createdAt(),
  },
  (t) => [
    /** A holder stands at a subject once, whatever his level. */
    unique('agent_shares_subject_holder_key')
      .on(
        t.agentId,
        t.documentId,
        t.fileId,
        t.projectId,
        t.roleId,
        t.userId,
        t.everyone,
      )
      .nullsNotDistinct(),
    index('agent_shares_document_idx').on(t.documentId),
    index('agent_shares_file_idx').on(t.fileId),
    index('agent_shares_project_idx').on(t.projectId),
    index('agent_shares_role_idx').on(t.roleId),
    index('agent_shares_user_idx').on(t.userId),
    check(
      'agent_shares_subject_check',
      sql`num_nonnulls(${t.agentId}, ${t.documentId}, ${t.fileId}, ${t.projectId}) = 1`,
    ),
    check(
      'agent_shares_holder_check',
      sql`num_nonnulls(${t.roleId}, ${t.userId}, nullif(${t.everyone}, false)) = 1`,
    ),
    check(
      'agent_shares_level_check',
      sql`${isOneOf(t.level, ItemLevelSchema.options)} and (${t.level} = ${literal(view)} or ${t.documentId} is not null)`,
    ),
  ],
);
