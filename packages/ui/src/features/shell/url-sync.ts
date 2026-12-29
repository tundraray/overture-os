import { parseShellRoute, pathOf, threadPath } from '@overture-os/client';
import type { AppPlatform } from '../../app-platform';

export type UrlSyncInput = {
  /** Settled remote id of the active thread; undefined for a new, not yet created thread. */
  remoteId: string | undefined;
  platform: Pick<AppPlatform, 'address' | 'replaceAddress' | 'navigate'>;
};

/**
 * Mirrors a runtime-initiated thread change into the address (onThreadIdChange), on a conversation's route only — the
 * archive screen keeps its own path (history-organisation, «Адрес экрана архива»):
 * - a settled thread replaces the current entry with its path, so the first send from `/`
 *   does not leave an empty-chat entry behind;
 * - leaving a thread (e.g. the open thread was deleted) replaces `/chat/…` with `/`.
 */
export function syncUrlWithThread({ remoteId, platform }: UrlSyncInput): void {
  const current = pathOf(platform.address());
  const route = parseShellRoute(current);
  if (route.kind !== 'chat') return;
  if (remoteId !== undefined) {
    const path = threadPath(remoteId);
    if (current !== path) platform.replaceAddress(path);
    return;
  }
  if (route.threadId !== undefined) platform.navigate('/', { replace: true });
}
