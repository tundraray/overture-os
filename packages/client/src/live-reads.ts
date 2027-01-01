import type { LiveChangeKind } from '@overture-os/contracts';

import { createCoalescedRunner } from './coalesced-runner';
import type { LiveStore } from './live-store';

/** Live changes ask for a re-read no more than once a second. */
export const REREAD_INTERVAL_MS = 1000;

/** The reads of a store that follows the live stream. `read` never rejects: it handles its own failure. */
export function createLiveReads({
  live,
  kinds,
  read,
}: {
  live: Pick<LiveStore, 'onChange' | 'onReady'>;
  kinds: readonly LiveChangeKind[];
  read: () => Promise<void>;
}) {
  const { request, cancel } = createCoalescedRunner(read, {
    minIntervalMs: REREAD_INTERVAL_MS,
  });

  return {
    request,
    /** Reads now, on every `ready` of the stream and on each change of `kinds`; the returned function stops it. */
    follow: (): (() => void) => {
      const ask = (): void => {
        void request();
      };

      const stopChanges = live.onChange({ kinds }, ask);
      const stopReady = live.onReady(ask);
      ask();

      return () => {
        stopChanges();
        stopReady();
        cancel();
      };
    },
  };
}
