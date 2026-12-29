'use client';

import { useMemo } from 'react';
import { useAuiState } from '@assistant-ui/react';

/** The title of every conversation the shell knows, by its id; an untitled one has an empty title. */
export function useThreadTitles(): ReadonlyMap<string, string> {
  const items = useAuiState((s) => s.threads.threadItems);
  return useMemo(
    () =>
      new Map(
        items.flatMap(({ remoteId, title }) =>
          remoteId === undefined ? [] : [[remoteId, title?.trim() ?? '']],
        ),
      ),
    [items],
  );
}
