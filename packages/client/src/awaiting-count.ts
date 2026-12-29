import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ChatApi } from './chat-api';
import { createCoalescedRunner } from './coalesced-runner';

/** The count re-reads by live changes no more than once a second. */
const REREAD_INTERVAL_MS = 1000;

export type AwaitingCountState = {
  /** Open decision requests in all the user's conversations; 0 until the first read. */
  count: number;
};

export type AwaitingCountStore = StoreApi<AwaitingCountState> & {
  /**
   * Reads the count now and again whenever `subscribe` asks. One shell piece calls it while the shell is mounted, so
   * the reads are never doubled; the returned function stops them.
   */
  follow: () => () => void;
};

/**
 * The one count of decisions waiting for the user that the title and the icon show, so they always agree. A failed
 * read keeps the previous number.
 */
export function createAwaitingCountStore({
  api,
  subscribe,
  onError,
}: {
  api: Pick<ChatApi, 'getAwaitingCount'>;
  /** Asks for a new read when the live stream opens and when any conversation's state changes or it is deleted. */
  subscribe: (read: () => void) => () => void;
  onError: (error: unknown) => void;
}): AwaitingCountStore {
  const store = createStore<AwaitingCountState>()(() => ({ count: 0 }));

  const follow = (): (() => void) => {
    // Resolves in every case, so the runner never hands a rejection to `request()` callers.
    const runner = createCoalescedRunner(
      async () => {
        try {
          const { count } = await api.getAwaitingCount();
          store.setState({ count });
        } catch (error) {
          onError(error);
        }
      },
      { minIntervalMs: REREAD_INTERVAL_MS },
    );
    const read = (): void => {
      void runner.request();
    };
    const unsubscribe = subscribe(read);
    read();
    return () => {
      unsubscribe();
      runner.cancel();
    };
  };

  return Object.assign(store, { follow });
}
