import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { MEMORY_REVIEW_TASK_TYPE } from '@overture-os/contracts';

/**
 * A conversation its owner sees in his lists, search and documents: his, its task not deleted (the one deletion
 * mark lives on the tasks of the tree, data-model KD-2) and not a nightly review's, which works on his behalf and is
 * opened only by its id (daily-learning KD-4, AC-05.2). A review starts no sub-agents, so its root is its only
 * conversation. `task` is the conversation's own task, joined by the caller.
 */
export const seenByOwner = (
  conversation: { readonly ownerId: AnyPgColumn },
  task: { readonly deletedAt: AnyPgColumn; readonly type: AnyPgColumn },
  ownerId: string,
): SQL =>
  sql`(${conversation.ownerId} = ${ownerId} and ${task.deletedAt} is null and ${task.type} <> ${MEMORY_REVIEW_TASK_TYPE})`;
