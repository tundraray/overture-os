'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { createCoalescedRunner } from '@overture-os/client';
import { useShellServices } from './shell-services';

/** Re-reads by live changes no more often than once a second, like the sidebar's counter. */
const REREAD_INTERVAL_MS = 1000;

/**
 * While a screen is open it re-reads on any conversation's state, row or deletion, on every notice and on every
 * reconnect. What changes the schedules and the tracker's list — a trigger, an agent's report — writes into a
 * conversation, and a refused trigger, which has none, comes as a notice, so this shows it without a reload.
 * `entriesOf` — the conversations whose own records, without those of their sub-agents, re-read it too.
 */
export function useReloadOnAnyChange(
  reload: () => void,
  entriesOf: readonly string[] = [],
): void {
  const { live } = useShellServices();
  const reloadRef = useRef(reload);
  useLayoutEffect(() => {
    reloadRef.current = reload;
  });
  const threadIds = entriesOf.join(' ');
  useEffect(() => {
    // `reload` only starts reads; it never rejects, so the runner never hands a rejection on.
    const runner = createCoalescedRunner(
      async () => {
        reloadRef.current();
      },
      { minIntervalMs: REREAD_INTERVAL_MS },
    );
    const request = (): void => {
      void runner.request();
    };
    const unsubscribers = [
      live.onChange({ kinds: ['state', 'summary', 'deleted'] }, request),
      // The root agent's id is the conversation's.
      ...threadIds
        .split(' ')
        .filter(Boolean)
        .map((threadId) =>
          live.onChange(
            { kinds: ['entries'], threadId, agentId: threadId },
            request,
          ),
        ),
      live.onNotice(request),
      live.onReady(request),
    ];
    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      runner.cancel();
    };
  }, [live, threadIds]);
}
