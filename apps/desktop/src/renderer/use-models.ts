import { useCallback, useEffect, useState } from 'react';
import type { ModelListResource } from '@overture-os/ui';

/** The open tabs share one catalogue. Opening the menu refreshes the available models. */
export function useModels(connected: boolean): ModelListResource {
  const [list, setList] = useState<Omit<ModelListResource, 'reload'>>({
    status: 'loading',
    data: undefined,
  });
  const reload = useCallback(() => {
    setList((previous) => ({ ...previous, status: 'loading' }));
    void window.desktop.models().then(
      (data) => setList({ data, status: 'ready' }),
      () => setList((previous) => ({ ...previous, status: 'error' })),
    );
  }, []);
  useEffect(() => {
    if (connected) reload();
  }, [connected, reload]);
  return { ...list, reload };
}
