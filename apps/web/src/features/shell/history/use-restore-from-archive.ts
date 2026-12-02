import { useCallback } from 'react';
import { useAui } from '@assistant-ui/react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { useShellServices } from '../shell-actions';

/**
 * "Restore" from the notice, the row «Archived», the archive screen and the palette (history-organisation KD-2): takes
 * the conversation out of the archive, then re-reads page 1 of the list even when later pages are loaded — only the
 * server knows where it returns. A refusal is logged and shown (MC-5); resolves whether it was restored.
 */
export function useRestoreFromArchive(): (
  threadId: string,
) => Promise<boolean> {
  const aui = useAui();
  const { apiClient } = useShellServices();
  const t = useTranslations('shell.thread');
  return useCallback(
    async (threadId) => {
      try {
        await apiClient.setThreadArchived(threadId, false);
      } catch (error) {
        logger.error('[web-shell] thread restore failed', {
          threadId,
          ...describeApiError(error),
        });
        toast.error(t('restoreFailed'));
        return false;
      }
      logger.info('[web-shell] thread restored', { threadId });
      // A failed read shows the list's own error; the restore itself is done.
      await aui.threads.reload();
      return true;
    },
    [aui, apiClient, t],
  );
}
