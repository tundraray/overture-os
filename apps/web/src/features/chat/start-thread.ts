import { startThread } from '@overture-os/client';
import type { ThreadSummary } from '@overture-os/contracts';
import type { LiveStore } from '@/lib/live/live-store';
import type { ShellStatusStore } from '@/lib/shell/shell-status-store';
import type { ThreadsApiClient } from './threads-api-client';

type StartThreadDeps = {
  api: Pick<ThreadsApiClient, 'createThread'>;
  status: ShellStatusStore;
  live: Pick<LiveStore, 'watch'>;
};

export function startWebThread({
  api,
  status,
  live,
}: StartThreadDeps): Promise<ThreadSummary> {
  return startThread({
    api,
    markReady: (id) => status.getState().setHistory(id, 'ready'),
    watch: (id) => live.watch(`thread:${id}`),
  });
}
