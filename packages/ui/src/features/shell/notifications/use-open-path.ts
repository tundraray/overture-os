'use client';

import { useCallback } from 'react';

import {
  focusShellTarget,
  focusTargetOf,
  useAppPlatform,
  useLogger,
} from '../../../lib';
import { leaveTo, useShellServices } from '../../../lib/shell';

/** Opens the address a clicked notification leads to and puts focus where its screen starts; unsaved changes are asked about first. */
export function useOpenPath(): (path: string) => void {
  const logger = useLogger();
  const { leaveGuard } = useShellServices();
  const platform = useAppPlatform();
  return useCallback(
    (path) =>
      leaveTo({
        platform,
        leaveGuard,
        address: path,
        arrived: () =>
          focusShellTarget(focusTargetOf(path), logger, { byCommand: true }),
      }),
    [leaveGuard, platform, logger],
  );
}
