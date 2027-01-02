import type {
  ConversationChangeSignal,
  LiveChangeKind,
} from '@overture-os/contracts';
import type { RuntimeTasksRepository } from '@overture-os/db';

/**
 * The `LISTEN` channel of what the runtime does not know about: a conversation's title, notification level,
 * deletion and attention events, and the notices about a page that is not a conversation. Each
 * notification is a ready event with its owner (`ConversationChangeSignal`); the API's live hub sends it to that
 * owner's streams as it is.
 */
export const CONVERSATION_CHANGE_CHANNEL = 'conversation_change';

/**
 * Sends the event to the owner's streams when the open transaction commits; call it in the transaction of the
 * write it tells about. The owner comes from the conversation's row or the step's context, never from a client.
 */
export function signalConversation(
  rows: Pick<RuntimeTasksRepository, 'notify'>,
  signal: ConversationChangeSignal,
): Promise<void> {
  return rows.notify(CONVERSATION_CHANGE_CHANNEL, signal);
}

/** The `change` event of a conversation to its owner, sent as {@link signalConversation} sends it. */
export function signalChange(
  rows: Pick<RuntimeTasksRepository, 'notify'>,
  change: {
    readonly ownerId: string;
    readonly threadId: string;
    readonly kind: LiveChangeKind;
    readonly agentId?: string;
  },
): Promise<void> {
  const { ownerId, ...data } = change;
  return signalConversation(rows, {
    ownerId,
    event: { type: 'change', data },
  });
}
