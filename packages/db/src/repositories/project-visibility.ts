import { sql, type SQL } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';

import {
  agentShares,
  conversations,
  files,
  identityRoles,
  projects,
} from '../schema';

import { isHeldBy } from './identity-roles.repository';

const project = alias(projects, 'seen_project');
const share = alias(agentShares, 'project_share');
const treeRoot = alias(conversations, 'seen_tree_root');
const mentionedRoot = alias(conversations, 'mentioned_root');

/**
 * The user sees the project: he owns it, or it is open to him, to a role he holds or to everyone. He is given by his id
 * or by the column that holds it; his roles are read here, so a caller needs nothing else.
 */
export const seesProject = (
  projectId: AnyPgColumn,
  userId: string | AnyPgColumn,
): SQL =>
  sql`exists (select 1 from ${projects} ${project}
    where ${project.id} = ${projectId} and (${project.ownerId} = ${userId} or exists (
      select 1 from ${agentShares} ${share}
      where ${share.projectId} = ${project.id} and (${share.everyone} or ${share.userId} = ${userId} or ${share.roleId} in (
        select ${identityRoles.id} from ${identityRoles} where ${isHeldBy(userId)})))))`;

/**
 * The project of a root conversation does not hide it from the user: the root is outside projects or he sees its
 * project. `projectId` is the root's column; a condition on a sub-agent's conversation takes it from the root.
 */
export const seesRootProject = (
  projectId: AnyPgColumn,
  userId: string | AnyPgColumn,
): SQL => sql`(${projectId} is null or ${seesProject(projectId, userId)})`;

/** {@link seesRootProject} for a task of any depth, by the root of its tree. */
export const seesTree = (
  rootId: AnyPgColumn,
  userId: string | AnyPgColumn,
): SQL<boolean> => sql<boolean>`exists (select 1 from ${conversations} ${treeRoot}
    where ${treeRoot.id} = ${rootId} and ${seesRootProject(treeRoot.projectId, userId)})`;

/**
 * The file is a snapshot its owner does not see: of the document he had open, or of a mention of his own conversation in a
 * project closed to him. A deleted conversation does not hide its snapshots. Every read for a person leaves such a file
 * out; the agent reads it.
 */
export const isHiddenSnapshot: SQL<boolean> = sql<boolean>`(${files.openDocument} or exists (
    select 1 from ${conversations} ${mentionedRoot}
    where ${mentionedRoot.id} = ${files.mentionedRootId} and ${mentionedRoot.ownerId} = ${files.ownerId}
      and not ${seesRootProject(mentionedRoot.projectId, files.ownerId)}))`;
