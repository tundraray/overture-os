'use client';

import { useEffect, useEffectEvent } from 'react';

import { createCoalescedRunner, REREAD_INTERVAL_MS } from '@overture-os/client';

/**
 * Calls `reload` when what `subscribe` listens to asks for it: the first request reads now, the rest of a burst share
 * one more read. It never reads on mount: the resource has read then. `subscribe` returns its unsubscribers and is
 * stable between renders: a new one subscribes again.
 */
export function useCoalescedReload(
  reload: () => void,
  subscribe: (request: () => void) => readonly (() => void)[],
): void {
  const read = useEffectEvent(reload);

  useEffect(() => {
    // `reload` only starts reads; it never rejects, so the runner never hands a rejection on.
    const runner = createCoalescedRunner(async () => read(), {
      minIntervalMs: REREAD_INTERVAL_MS,
    });

    const unsubscribers = subscribe(() => void runner.request());

    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      runner.cancel();
    };
  }, [subscribe]);
}
