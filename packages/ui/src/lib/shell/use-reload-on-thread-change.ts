'use client';

import { useCallback } from 'react';

import { useShellServices } from './shell-services';
import { useCoalescedReload } from './use-coalesced-reload';

/**
 * Calls `reload` on the records of any agent of the conversation `threadId`, on its state and on the user's change
 * of one of its documents: the change does not say whose agent or which document it is. Every `ready` of the stream
 * reads too, because the changes before it are lost. A null `threadId` listens to nothing.
 */
export function useReloadOnThreadChange(
  threadId: string | null,
  reload: () => void,
): void {
  const { live } = useShellServices();

  const subscribe = useCallback(
    (request: () => void) =>
      threadId === null
        ? []
        : [
            live.onChange(
              { kinds: ['entries', 'state', 'documents'], threadId },
              request,
            ),
            live.onReady(request),
          ],
    [live, threadId],
  );

  useCoalescedReload(reload, subscribe);
}
