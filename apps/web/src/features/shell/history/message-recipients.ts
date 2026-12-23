import type { ThreadListEntry } from './group-threads';

/** A selected conversation the message can go to: a chat the server already has. */
export type MessageRecipient = ThreadListEntry & { remoteId: string };

/** Who of the selected rows gets one message, and how many training conversations among them do not. */
export type MessageRecipients = {
  recipients: MessageRecipient[];
  trainings: number;
};

/**
 * A training conversation is written to only from inside it: its root is the trainer, so its row is not forkable. A row
 * still being created has no id on the server and counts as neither.
 */
export function messageRecipientsOf(
  entries: readonly ThreadListEntry[],
): MessageRecipients {
  const created = entries.flatMap((entry) =>
    entry.remoteId === undefined
      ? []
      : [{ ...entry, remoteId: entry.remoteId }],
  );
  const recipients = created.filter((entry) => entry.forkable);
  return { recipients, trainings: created.length - recipients.length };
}
