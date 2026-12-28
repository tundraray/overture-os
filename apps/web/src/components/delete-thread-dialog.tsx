'use client';

import {
  DeleteThreadDialog as Dialog,
  type DeleteThreadDialogProps,
} from '@overture-os/ui';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { useShellServices } from '@/lib/shell/shell-services';

export function DeleteThreadDialog(
  props: Omit<DeleteThreadDialogProps, 'readHasAgents'>,
) {
  const { apiClient } = useShellServices();
  return (
    <Dialog
      {...props}
      readHasAgents={async (threadId) => {
        try {
          return (await apiClient.getThreadAgents(threadId)).length > 0;
        } catch (error) {
          logger.warn('thread agents read failed', {
            ...describeApiError(error),
            threadId,
          });
          return false;
        }
      }}
    />
  );
}
