import type { ThreadSummary } from '@overture-os/contracts';
import type { LiveStore } from '@/lib/live/live-store';
import type { ShellStatusStore } from '@/lib/shell/shell-status-store';
import type { ThreadsApiClient } from './threads-api-client';

export type StartThreadDeps = {
  api: Pick<ThreadsApiClient, 'createThread'>;
  status: ShellStatusStore;
  live: Pick<LiveStore, 'watch'>;
};

/**
 * Creates a conversation for a first message sent from this tab. It has no stored history to load, so it is ready at
 * once, and the stream watches it before the caller sends, so the answer's first parts are not lost.
 */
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
