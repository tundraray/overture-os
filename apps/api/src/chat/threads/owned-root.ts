import type { RootSession, ConversationOperations } from '@overture-os/agents';
import { isUuid } from '../../common/is-uuid';
import { httpError } from '../../common/api-error';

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
