'use client';

import { useEffect } from 'react';

import { SCREEN_EDIT } from '../../documents/leave-guard';
import { useShellServices } from '../../lib/shell/shell-services';

/** Leaving the screen asks about the record's unsaved changes, naming it, while `held`. */
export function useHeldRecord(held: boolean, name: string): void {
  const { leaveGuard } = useShellServices();

  useEffect(() => {
    if (held) leaveGuard.hold(SCREEN_EDIT, { kind: 'record', name });
    else leaveGuard.release(SCREEN_EDIT);
  }, [held, name, leaveGuard]);

  useEffect(() => () => leaveGuard.release(SCREEN_EDIT), [leaveGuard]);
}
