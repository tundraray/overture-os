import {
  createReadErrors,
  useResource as useSharedResource,
  usePagedResource as useSharedPagedResource,
  type Page,
} from '@overture-os/ui';
import { logger } from '@/lib/logger';

const readErrors = createReadErrors(logger);

export function useResource<T>(
  load: () => Promise<T>,
  key: string,
  label = 'admin',
) {
  return useSharedResource(load, key, label, readErrors);
}

export function usePagedResource<T>(
  loadPage: (cursor: string | null) => Promise<Page<T>>,
  key: string,
  label = 'admin',
) {
  return useSharedPagedResource(loadPage, key, label, readErrors);
}
