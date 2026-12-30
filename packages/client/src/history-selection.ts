import type {
  CliExecutor,
  ConversationState,
  NotificationLevel,
} from '@overture-os/contracts';

/** A conversation's history taken from another one: a fork, or an export file (history-organisation KD-7). */
export type ThreadOrigin = 'fork' | 'import';

export type ThreadListEntry = {
  id: string;
  remoteId: string | undefined;
  title: string | undefined;
  activityAt: number;
  /** The row's menu offers "Fork chat" (create-and-test FK-01). */
  forkable: boolean;
  /**
   * Where the history came from: a fork shows the branch icon (FK-02), a conversation imported from an export file the
   * import icon (history-organisation MC-17); `null` — its own history.
   */
  origin: ThreadOrigin | null;
  /** The CLI the conversation is with; `null` — with an agent on a model. */
  executor: CliExecutor | null;
  /** What the conversation is doing (improvements IM-09); `null` — read and idle, no mark. */
  state: ConversationState | null;
  /** The main agent has answered in it (read-marks KD-4). */
  answered: boolean;
  /** The user titled it by hand: no "Update title" (read-marks KD-5). */
  titleSetByHand: boolean;
  /** The project it belongs to; `null` — outside projects. */
  projectId: string | null;
  /** The conversation's own notification level; `null` — as the user's default (live-feed KD-7). */
  notificationLevel: NotificationLevel | null;
};

/** "Mark as read" and "Mark as unread" of a row: its menu shows them, the selection panel applies them (read-marks KD-7). */
export type MarkItems = { read: boolean; unread: boolean };

export type Mark = keyof MarkItems;

/**
 * A conversation on screen offers neither: the user sees its answers as they come; nor does one where the main
 * agent has not answered yet (AC-15.3). "Read" takes off a "new answer"
 * or "failed" mark; "unread" brings one back on a conversation without a mark.
 */
export function markItemsOf({
  state,
  answered,
  onScreen,
}: {
  state: ConversationState | null;
  answered: boolean;
  onScreen: boolean;
}): MarkItems {
  if (onScreen || !answered) return { read: false, unread: false };
  return {
    read: state === 'new_answer' || state === 'failed',
    unread: state === null,
  };
}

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

/**
 * The mark a row shows (improvements KD-5): a conversation on screen — the open one or the beside conversation —
 * never lights "new answer" or "failed", since the user sees that answer as it comes.
 */
export function shownState(
  state: ConversationState | null,
  { onScreen }: { onScreen: boolean },
): ConversationState | null {
  if (onScreen && (state === 'new_answer' || state === 'failed')) return null;
  return state;
}

export async function eachOf<Entry>(
  entries: readonly Entry[],
  act: (entry: Entry) => Promise<boolean>,
): Promise<Entry[]> {
  const done = await Promise.all(entries.map(act));
  return entries.filter((_, index) => done[index]);
}
