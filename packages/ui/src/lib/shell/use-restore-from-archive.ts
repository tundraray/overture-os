'use client';

import { useAui } from '@assistant-ui/react';
import { useCallback } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { describeApiError } from '@overture-os/client';

import { useLogger } from '../../app-platform';

import { useShellServices } from './shell-services';

/**
 * Takes the conversation out of the archive and logs the outcome, with no notice and no re-read: the caller shows the
 * refusal and re-reads the list. Resolves whether it was restored.
 */
export function useUnarchiveThread(): (threadId: string) => Promise<boolean> {
  const logger = useLogger();
  const { apiClient } = useShellServices();
  return useCallback(
    async (threadId) => {
      try {
        await apiClient.setThreadArchived(threadId, false);
      } catch (error) {
        logger.error('[web-shell] thread restore failed', {
          threadId,
          ...describeApiError(error),
        });
        return false;
      }
      logger.info('[web-shell] thread restored', { threadId });
      return true;
    },
    [apiClient, logger],
  );
}

/**
 * "Restore" from the notice, the row «Archived», the archive screen and the palette (history-organisation KD-2): takes
 * the conversation out of the archive, then re-reads page 1 of the list even when later pages are loaded — only the
 * server knows where it returns. A refusal is shown (MC-5); resolves whether it was restored.
 */
export function useRestoreFromArchive(): (
  threadId: string,
) => Promise<boolean> {
  const aui = useAui();
  const unarchive = useUnarchiveThread();
  const t = useTranslations('shell.thread');
  return useCallback(
    async (threadId) => {
      if (!(await unarchive(threadId))) {
        toast.error(t('restoreFailed'));
        return false;
      }
      // A failed read shows the list's own error; the restore itself is done.
      await aui.threads.reload();
      return true;
    },
    [aui, unarchive, t],
  );
}
