'use client';

import {
  MyPromptsDialog as Dialog,
  type MyPromptsDialogProps,
} from '@overture-os/ui';
import { readErrors } from '@/hooks/use-resource';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { useShellServices } from '@/lib/shell/shell-services';

export function MyPromptsDialog(
  props: Omit<MyPromptsDialogProps, 'listPrompts' | 'setStar' | 'readErrors'>,
) {
  const { apiClient } = useShellServices();
  return (
    <Dialog
      {...props}
      readErrors={readErrors}
      listPrompts={apiClient.listPrompts}
      setStar={async ({ threadId, seq }, starred) => {
        try {
          await (starred ? apiClient.starMessage : apiClient.unstarMessage)(
            threadId,
            seq,
          );
        } catch (error) {
          logger.warn('[web-prompts] star failed', {
            ...describeApiError(error),
            threadId,
            seq,
            starred,
          });
          throw error;
        }
      }}
    />
  );
}
