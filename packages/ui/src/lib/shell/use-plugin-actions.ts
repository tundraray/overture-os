'use client';

import type { PluginActions } from '@overture-os/contracts';
import { pluginActionsApi } from '@overture-os/client';
import { useReloadOnReconnect } from './use-reload-on-reconnect';
import { useReadErrors } from '../../read-errors';
import { useResource, type Resource } from '../../use-resource';

/**
 * The shipped plugins with their actions: the one list behind the plugin's page, its row in the panel's «+» and the
 * buttons of its tab. Read again each time the live stream opens.
 */
export function usePluginActions(): Resource<PluginActions[]> {
  const plugins = useResource(
    pluginActionsApi.list,
    '',
    'plugin actions',
    useReadErrors(),
  );
  useReloadOnReconnect(plugins);
  return plugins;
}
