import { useEffect } from 'react';
import type { Resource } from '@overture-os/ui';

/** Calls `listener` each time a live stream opens. */
export const onStreamReady = (listener: () => void) =>
  window.desktop.onEvent((_source, event) => {
    if (event.type === 'ready') listener();
  });

/** Repeats a failed read once a live stream opens, as it does after a lost connection. */
export function useRetryOnReady({ status, reload }: Resource<unknown>) {
  useEffect(() => {
    if (status === 'error') return onStreamReady(reload);
  }, [status, reload]);
}
