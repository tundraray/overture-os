import type { ThreadSummary } from '@overture-os/contracts';

import type { LiveStore } from './live-store';
import type { ShellStatusStore } from './shell-status-store';
import type { ThreadsApiClient } from './threads-api-client';

type StartThreadDeps = {
  api: Pick<ThreadsApiClient, 'createThread'>;
  status: ShellStatusStore;
  live: Pick<LiveStore, 'watch'>;
};

/** Creates a conversation with an empty history and watches it before its first message is sent. */
export async function startThread({
  api,
  status,
  live,
}: StartThreadDeps): Promise<ThreadSummary> {
  const thread = await api.createThread();
  status.getState().setHistory(thread.id, 'ready');
  await live.watch(`thread:${thread.id}`);
  return thread;
}
