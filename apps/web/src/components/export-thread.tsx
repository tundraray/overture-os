'use client';

import { exportFileName } from '@overture-os/client';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useThreadTransferErrors } from '@overture-os/ui';
import { useShellServices } from '@/lib/shell/shell-services';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
/**
 * HO-09: the conversation's export file, saved by the browser under the name MC-10 — the menus and the palette. A
 * refusal shows MC-10: the limit of `EXPORT_TOO_LARGE`, the general text otherwise.
 */
export function useExportThread(): (
  threadId: string,
  title: string | null | undefined,
) => Promise<void> {
  const t = useTranslations('shell.export');
  const { exportFailure } = useThreadTransferErrors();
  const { apiClient } = useShellServices();
  return async (threadId, title) => {
    try {
      await apiClient.exportThread(
        threadId,
        exportFileName(title, t('untitled')),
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
