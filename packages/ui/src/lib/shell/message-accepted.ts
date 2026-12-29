import type { ShellServices } from './shell-services';

/**
 * What the shell does once the server has taken a message for a conversation: its row rises in the list, and the offer
 * to turn on notifications may appear, since an agent's work starts.
 */
export function noteThreadMessageAccepted(
  { status, notifications }: Pick<ShellServices, 'status' | 'notifications'>,
  itemId: string,
): void {
  status.getState().bumpActivity(itemId, Date.now());
  notifications.noteMessageAccepted();
}
