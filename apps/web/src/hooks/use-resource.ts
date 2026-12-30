import {
  useResource as useSharedResource,
  usePagedResource as useSharedPagedResource,
  type Page,
} from '@overture-os/ui';

/** The shared hook for the admin panel: a failed read is logged under `admin` unless the screen names another area. */
export const useResource = <T>(
  load: () => Promise<T>,
  key: string,
  label = 'admin',
) => useSharedResource(load, key, label);

export const usePagedResource = <T>(
  loadPage: (cursor: string | null) => Promise<Page<T>>,
  key: string,
) => useSharedPagedResource(loadPage, key, 'admin');
