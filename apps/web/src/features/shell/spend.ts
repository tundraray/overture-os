'use client';

import { useEffect } from 'react';
import type { SpendResponse } from '@overture-os/contracts';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { describeApiError } from '@/lib/api/api-request';
import type { logger as appLogger } from '@/lib/logger';
import { useShellServices } from '@/lib/shell/shell-services';

/** SP-01 as the user block reads it; the block words it (design-web.md, KD-5). */
export type SpendState =
  | { kind: 'loading' }
  | { kind: 'ready'; spend: SpendResponse }
  | { kind: 'error' };

/**
 * The month's spend, read once per shell (design-web.md, FR-29): the drawer and the icon strip remount the user
 * block, so the read lives in the shell's services, not in the component. A failure stays until the shell remounts.
 */
export type SpendStore = StoreApi<SpendState> & {
  /** Starts the one read; later calls do nothing. */
  load: () => void;
};

export function createSpendStore({
  api,
  logger,
}: {
  api: ThreadsApiClient;
  logger: typeof appLogger;
}): SpendStore {
  const store = createStore<SpendState>()(() => ({ kind: 'loading' }));
  let started = false;

  return Object.assign(store, {
    load: (): void => {
      if (started) return;
      started = true;
      api.getSpend().then(
        (spend) => store.setState({ kind: 'ready', spend }, true),
        (error: unknown) => {
          logger.warn('spend read failed', describeApiError(error));
          store.setState({ kind: 'error' }, true);
        },
      );
    },
  });
}

/** SP-01: the month's spend, read the first time the shell's user block mounts. */
export function useSpend(): SpendState {
  const { spend } = useShellServices();
  useEffect(() => spend.load(), [spend]);
  return useStore(spend);
}
