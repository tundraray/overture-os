import { createStore, type StoreApi } from 'zustand/vanilla';

import { createCoalescedRunner } from '@/lib/live/coalesced-runner';
import type { LiveStore } from '@/lib/live/live-store';
import type { logger as appLogger } from '@/lib/logger';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { describeApiError } from '@/lib/api/api-request';

/** live-feed design-web.md: the count re-reads by live changes no more than once a second. */
const REREAD_INTERVAL_MS = 1000;

export type AwaitingCountState = {
  /** Open decision requests in all the employee's conversations; 0 until the first read. */
  count: number;
};

export type AwaitingCountStore = StoreApi<AwaitingCountState> & {
  /**
   * Reads the count now and again on every `ready` of the stream and on any conversation's state or deletion
   * (live-feed KD-1). One shell piece calls it while the shell is mounted, so the reads are never doubled; the
   * returned function stops them.
   */
  follow: () => () => void;
};

export type CreateAwaitingCountStoreInput = {
  api: Pick<ThreadsApiClient, 'getAwaitingCount'>;
  live: Pick<LiveStore, 'onChange' | 'onReady'>;
  logger: Pick<typeof appLogger, 'warn'>;
};

/**
 * NV-01 and attention-push KD-4: the one count of decisions waiting for the employee that "Agents", the tab title
 * and the tab icon show, so they always agree. A failed read keeps the previous number.
 */
export function createAwaitingCountStore({
  api,
  live,
  logger,
}: CreateAwaitingCountStoreInput): AwaitingCountStore {
  const store = createStore<AwaitingCountState>()(() => ({ count: 0 }));

  const follow = (): (() => void) => {
    // Resolves in every case, so the runner never hands a rejection to `request()` callers.
    const runner = createCoalescedRunner(
      async () => {
        try {
          const awaiting = await api.getAwaitingCount();
          store.setState({ count: awaiting.count });
        } catch (error) {
          logger.warn('awaiting count read failed', describeApiError(error));
        }
      },
      { minIntervalMs: REREAD_INTERVAL_MS },
    );
    const read = (): void => {
      void runner.request();
    };
    const unsubscribers = [
      live.onChange({ kinds: ['state', 'deleted'] }, read),
      live.onReady(read),
    ];
    read();
    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      runner.cancel();
    };
  };

  return Object.assign(store, { follow });
}

/** AP-05 and NV-01: one rule for the title prefix and the badge — over 99 reads `99+`. */
export const awaitingLabel = (count: number): string =>
  count > 99 ? '99+' : String(count);
