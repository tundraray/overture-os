'use client';

import { useEffect } from 'react';

import { useShellServices } from '../../lib/shell/shell-services';
import { useReloadOnReconnect } from '../../lib/shell/use-reload-on-reconnect';

/** Reads the viewer's library list when the screen opens and each time the live stream opens again. */
export function useLibraryListRead(): void {
  const { libraryIndex } = useShellServices();

  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex]);

  useReloadOnReconnect({ reload: libraryIndex.refresh });
}
