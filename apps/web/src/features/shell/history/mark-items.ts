import type { ConversationState } from '@overture-os/contracts';

/** "Mark as read" and "Mark as unread" of a row: its menu shows them, the selection panel applies them (read-marks KD-7). */
export type MarkItems = { read: boolean; unread: boolean };

export type Mark = keyof MarkItems;

/**
 * A conversation on screen offers neither: the employee sees its answers as they come; nor does one where the main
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
