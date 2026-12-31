import { createStore, type StoreApi } from 'zustand/vanilla';

import { describeApiError } from './api-request';
import type { ChatApi } from './chat-api';
import { createLiveReads } from './live-reads';
import type { LiveStore } from './live-store';

export type AwaitingCountState = {
  /** Open decision requests in all the user's conversations; 0 until the first read. */
  count: number;
};

export type AwaitingCountStore = StoreApi<AwaitingCountState> & {
  /**
   * Reads the count now, on every `ready` of the stream and when any conversation's state changes or it is deleted. One
   * shell piece calls it while the shell is mounted, so the reads are never doubled; the returned function stops them.
   */
  follow: () => () => void;
};

/**
 * The one count of decisions waiting for the user that the title and the icon show, so they always agree. A failed
 * read keeps the previous number.
 */
export function createAwaitingCountStore({
  api,
  live,
  logger,
}: {
  api: Pick<ChatApi, 'getAwaitingCount'>;
  live: Pick<LiveStore, 'onChange' | 'onReady'>;
  logger: {
    warn(message: string, fields: Record<string, unknown>): void;
  };
}): AwaitingCountStore {
  const store = createStore<AwaitingCountState>()(() => ({ count: 0 }));

  const read = async (): Promise<void> => {
    try {
      const { count } = await api.getAwaitingCount();
      store.setState({ count });
    } catch (error) {
      logger.warn('awaiting count read failed', describeApiError(error));
    }
  };

  return Object.assign(store, {
    // Each mount of the shell reads at once, however soon after the last one.
    follow: () =>
      createLiveReads({ live, kinds: ['state', 'deleted'], read }).follow(),
  });
}
