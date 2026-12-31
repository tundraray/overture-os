'use client';

import { useMemo } from 'react';
import { useStore } from 'zustand';

import {
  isRowShown,
  type SearchState,
  type SearchStore,
} from '@overture-os/client';

import { useAccess } from './shell-services';

/** A search as the user may see it: without the matches of conversations and projects found closed since. */
export function useShownSearch(store: SearchStore): SearchState {
  const state = useStore(store);
  const access = useAccess();
  return useMemo(
    () => ({
      ...state,
      matches: state.matches.filter((match) => isRowShown(access, match)),
    }),
    [state, access],
  );
}
