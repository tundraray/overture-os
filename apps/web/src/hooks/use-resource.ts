import {
  useResource as useSharedResource,
  usePagedResource as useSharedPagedResource,
  type Page,
  type ReadErrors,
} from '@overture-os/ui';
import { describeApiError } from '@/lib/api/api-request';
import { isNotFound } from '@/lib/admin-errors';
import { logger } from '@/lib/logger';

export type {
  ResourceStatus,
  Resource,
  Page,
  PagedResource,
} from '@overture-os/ui';

export const readErrors: ReadErrors = {
  isNotFound,
  report(label, error) {
    if (isNotFound(error))
      logger.warn(`${label}: read found nothing`, describeApiError(error));
    else logger.error(`${label}: read failed`, describeApiError(error));
  },
};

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
