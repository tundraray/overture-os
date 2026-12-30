'use client';

import type { PluginActions } from '@overture-os/contracts';
import { pluginActionsApi } from '@overture-os/client';
import { useReloadOnReconnect } from './use-reload-on-reconnect';
import { useReadErrors } from '../../read-errors';
import { useResource, type Resource } from '../../use-resource';

/**
 * The shipped plugins with their actions: the one list behind the plugin's page, its row in the panel's «+» and the
 * buttons of its tab. Read with the conversation (`null` — a new chat or no conversation) and each time the live
 * stream opens.
 */
export function usePluginActions(
  threadId: string | null,
): Resource<PluginActions[]> {
  const plugins = useResource(
    () => pluginActionsApi.list(threadId),
    threadId ?? '',
    'plugin actions',
    useReadErrors(),
  );
  useReloadOnReconnect(plugins);
  return plugins;
}
