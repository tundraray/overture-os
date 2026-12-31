import {
  NEW_THREAD_TARGET,
  newChatPath,
  newChatTargetOf,
  parseShellRoute,
  pathOf,
  type ShellStatusStore,
} from '@overture-os/client';
import { threadPath } from '@overture-os/contracts';

import type { AppPlatform } from '../../app-platform';

export type UrlSyncInput = {
  /** Settled remote id of the active thread; undefined for a new, not yet created thread. */
  remoteId: string | undefined;
  platform: Pick<AppPlatform, 'address' | 'replaceAddress' | 'navigate'>;
  status: ShellStatusStore;
};

/**
 * Mirrors a runtime-initiated thread change into the address (onThreadIdChange), on a conversation's and a new chat's
 * pages only:
 * - a conversation created by the first message replaces the page it was started on with its path, so no empty-chat
 *   entry stays behind; another page the user went to meanwhile keeps its address;
 * - leaving a thread (e.g. the open thread was deleted) replaces `/chat/…` with `/`, or with the page of the new chat
 *   whose first message did not go.
 */
export function syncUrlWithThread({
  remoteId,
  platform,
  status,
}: UrlSyncInput): void {
  const current = pathOf(platform.address());
  const route = parseShellRoute(current);
  const { startedFrom, newThreadSendFailure: failure } = status.getState();
  const openThreadId = route.kind === 'chat' ? route.threadId : undefined;
  if (remoteId !== undefined) {
    const newChat = newChatTargetOf(route);

    const startedHere =
      newChat !== undefined && startedFrom[remoteId] === newChat;

    const path = threadPath(remoteId);
    if ((openThreadId !== undefined || startedHere) && current !== path) {
      platform.replaceAddress(path);
    }

    return;
  }
  if (openThreadId === undefined) return;

  platform.navigate(
    newChatPath(
      failure?.threadId === openThreadId ? failure.target : NEW_THREAD_TARGET,
    ),
    { replace: true },
  );
}
