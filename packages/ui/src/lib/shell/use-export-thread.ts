'use client';

import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { describeApiError, exportFileName } from '@overture-os/client';

import { useLogger } from '../../app-platform';
import { useThreadTransferErrors } from '../../thread-transfer-errors';

import { useShellServices } from './shell-services';
import { useConversationName } from './use-assistant';

/**
 * HO-09: the conversation's export file, saved by the browser under the name MC-10 — the menus and the palette. A
 * refusal shows MC-10: the limit of `EXPORT_TOO_LARGE`, the general text otherwise.
 */
export function useExportThread(): (
  threadId: string,
  title: string | null | undefined,
) => Promise<void> {
  const logger = useLogger();
  const conversationName = useConversationName();
  const t = useTranslations('shell.export');
  const { exportFailure } = useThreadTransferErrors();
  const { apiClient } = useShellServices();
  return async (threadId, title) => {
    try {
      await apiClient.exportThread(
        threadId,
        exportFileName(
          conversationName({ id: threadId, title }),
          t('untitled'),
        ),
      );
    } catch (error) {
      logger.error('conversation export failed', {
        threadId,
        ...describeApiError(error),
      });
      toast.error(exportFailure(error));
    }
  };
}
