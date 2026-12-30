'use client';

import type { PluginActions, PluginActionsQuery } from '@overture-os/contracts';
import { pluginActionsApi } from '@overture-os/client';
import { useReloadOnReconnect } from './use-reload-on-reconnect';
import { useReadErrors } from '../../read-errors';
import { useResource, type Resource } from '../../use-resource';

/** Tells one place of a plugin's tab from another. */
export const pluginPlaceKey = ({
  threadId,
  projectId,
}: PluginActionsQuery): string => threadId ?? projectId ?? '';

const notAsked = new Promise<never>(() => {});

/**
 * The shipped plugins with their actions: the one list behind the plugin's page, its row in the panel's «+» and the
 * buttons of its tab. Read with the place it is asked for and each time the live stream opens; loading while the place
 * is `null`, not known yet.
 */
export function usePluginActions(
  place: PluginActionsQuery | null,
): Resource<PluginActions[]> {
  const plugins = useResource(
    () => (place === null ? notAsked : pluginActionsApi.list(place)),
    place === null ? 'unknown' : pluginPlaceKey(place),
    'plugin actions',
    useReadErrors(),
  );
  useReloadOnReconnect(plugins);
  return plugins;
}
