'use client';

import { useEffect } from 'react';

import { isHeld, SCREEN_EDIT } from '../../documents/leave-guard';
import type { PagedResource } from '../../use-resource';

import { useShellServices } from './shell-services';

type ReadOnOpen = Pick<PagedResource<unknown>, 'reload'> &
  Partial<Pick<PagedResource<unknown>, 'loadedMore'>>;

/**
 * A screen reads its data again each time the live stream opens, and on no conversation's change. A list with its next
 * page on screen stays as it is; a record stays while the screen holds an edit, with `edited` for what the form edits.
 * With `enabled: false` it waits for nothing.
 */
export function useReloadOnReconnect(
  { reload, loadedMore = false }: ReadOnOpen,
  {
    edited = false,
    enabled = true,
  }: { edited?: boolean; enabled?: boolean } = {},
): void {
  const { live, leaveGuard } = useShellServices();

  useEffect(() => {
    if (loadedMore || !enabled) return;

    return live.onReady(() => {
      if (edited && isHeld(leaveGuard.getState(), SCREEN_EDIT)) return;

      reload();
    });
  }, [live, leaveGuard, reload, loadedMore, edited, enabled]);
}
