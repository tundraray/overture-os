'use client';

import { useCallback } from 'react';

import { useShellServices } from './shell-services';
import { useCoalescedReload } from './use-coalesced-reload';

/**
 * While a screen is open it re-reads on any conversation's state, row or deletion, on a change of the user's tasks, on
 * every notice and on every reconnect.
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
      live.onTasks(request),
      live.onNotice(request),
      live.onReady(request),
    ],
    [live, threadIds],
  );

  useCoalescedReload(reload, subscribe);
}
