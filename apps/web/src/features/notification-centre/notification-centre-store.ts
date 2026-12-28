import { createNotificationCentreStore as createCentre } from '@overture-os/client';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { describeApiError } from '@/lib/api/api-request';
import type { LiveStore } from '@/lib/live/live-store';
import type { logger as appLogger } from '@/lib/logger';

export type { NotificationCentreStore } from '@overture-os/client';

export function createNotificationCentreStore({
  api,
  live,
  logger,
}: {
  api: Pick<ThreadsApiClient, 'listThreads' | 'markAllSeen'>;
  live: Pick<LiveStore, 'onChange' | 'onReady'>;
  logger: Pick<typeof appLogger, 'warn' | 'error'>;
}) {
  return createCentre({
    api,
    subscribe: (read) => {
      const stopChanges = live.onChange(
        { kinds: ['state', 'summary', 'deleted'] },
        read,
      );
      const stopReady = live.onReady(read);
      return () => {
        stopChanges();
        stopReady();
      };
    },
    onError: (operation, error, pages) => {
      if (operation === 'markAll')
        logger.error('mark all seen failed', describeApiError(error));
      else
        logger.warn(
          operation === 'loadMore'
            ? 'notification centre page read failed'
            : 'notification centre read failed',
          { pages, ...describeApiError(error) },
        );
    },
  });
}
