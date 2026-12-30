'use client';

import { useCallback } from 'react';

import { useShellServices } from './shell-services';
import { useCoalescedReload } from './use-coalesced-reload';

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
  const threadIds = entriesOf.join(' ');
  const subscribe = useCallback(
    (request: () => void) => [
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
    ],
    [live, threadIds],
  );
  useCoalescedReload(reload, subscribe);
}
