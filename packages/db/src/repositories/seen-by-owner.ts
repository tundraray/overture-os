import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import { MEMORY_REVIEW_TASK_TYPE } from '@overture-os/contracts';

import { seesRootProject } from './project-visibility';

/**
 * A conversation its owner sees in his lists, search and documents: his, its task not deleted (the one deletion
 * mark lives on the tasks of the tree), its root's project open to him and not a nightly review's,
 * which works on his behalf and is opened only by its id. A review starts no
 * sub-agents, so its root is its only conversation. `task` is the conversation's own task and `root` its tree's root
 * conversation, joined by the caller.
 */
export const seenByOwner = (
  {
    conversation,
    task,
    root,
  }: {
    readonly conversation: { readonly ownerId: AnyPgColumn };
    readonly task: {
      readonly deletedAt: AnyPgColumn;
      readonly type: AnyPgColumn;
    };
    readonly root: { readonly projectId: AnyPgColumn };
  },
  ownerId: string,
): SQL =>
  sql`(${conversation.ownerId} = ${ownerId} and ${task.deletedAt} is null and ${task.type} <> ${MEMORY_REVIEW_TASK_TYPE} and ${seesRootProject(root.projectId, ownerId)})`;
