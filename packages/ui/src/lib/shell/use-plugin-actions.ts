'use client';

import { pluginActionsApi } from '@overture-os/client';
import type { PluginActions } from '@overture-os/contracts';

import { useResource, type Resource } from '../../use-resource';

import { useReloadOnReconnect } from './use-reload-on-reconnect';

/**
 * The shipped plugins with their actions: the one list behind the plugin's page, its row in the panel's «+» and the
 * buttons of its tab. Read again each time the live stream opens.
 */
export function usePluginActions(): Resource<PluginActions[]> {
  const plugins = useResource(pluginActionsApi.list, '', 'plugin actions');
  useReloadOnReconnect(plugins);
  return plugins;
}
