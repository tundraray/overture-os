import type { ConversationOperations, RootSession } from '@overture-os/agents';
import { ASSISTANT_TASK_TYPE } from '@overture-os/contracts';

import { httpError } from '../../common/api-error';
import { isUuid } from '../../common/is-uuid';

/** The owner's conversation; a malformed, missing or foreign id is `THREAD_NOT_FOUND`. */
export async function ownedRoot(
  conversationOps: ConversationOperations,
  threadId: string,
  ownerId: string,
): Promise<RootSession> {
  const root = isUuid(threadId)
    ? await conversationOps.root(threadId, ownerId)
    : undefined;

  if (root === undefined) throw httpError('THREAD_NOT_FOUND');

  return root;
}

/**
 * The owner's conversation for an operation that places, titles, copies or removes it: the permanent conversation with
 * the assistant is 409 `ASSISTANT_CONVERSATION`, any other answer is {@link ownedRoot}'s.
 */
export async function ownedOrdinaryRoot(
  conversationOps: ConversationOperations,
  threadId: string,
  ownerId: string,
): Promise<RootSession> {
  const root = await ownedRoot(conversationOps, threadId, ownerId);
  if (root.type === ASSISTANT_TASK_TYPE) {
    throw httpError('ASSISTANT_CONVERSATION');
  }

  return root;
}
