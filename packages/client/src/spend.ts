import { createStore, type StoreApi } from 'zustand/vanilla';

import type { SpendResponse } from '@overture-os/contracts';

import { describeApiError } from './api-request';
import type { ThreadsApiClient } from './threads-api-client';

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
  api: Pick<ThreadsApiClient, 'getSpend'>;
  logger: {
    warn(message: string, fields: Record<string, unknown>): void;
  };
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
