import { useCallback } from 'react';
import { useAui } from '@assistant-ui/react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { useShellServices } from '@/lib/shell/shell-services';

/** How long the archive notice with "Restore" stays (HO-05: as long as an error notice). */
export const ARCHIVE_NOTICE_MS = 6000;

/** A list row as the archive needs it: the library's item id and the server id. */
export type ArchivedRow = { id: string; remoteId: string | undefined };

/**
 * "Archive" from the row's menu and the palette (history-organisation KD-2): the row's `custom` gets `archivedAt`, the
 * library hides the row at once and the list adapter sends the archive. Resolves false when the server refused: the
 * library shows the row again and the adapter has reported MC-5.
 */
export function useArchiveThread(): (row: ArchivedRow) => Promise<boolean> {
  const aui = useAui();
  const { listAdapter } = useShellServices();
  return useCallback(
    async (row) => {
      // The library's item runtime: `updateCustom` resolves once the server has answered.
      const item = aui.threads.item({ id: row.id }).__internal_getRuntime?.();
      if (item === undefined) {
        logger.error(
          '[web-shell] thread archive unavailable: no item runtime',
          {
            threadId: row.id,
          },
        );
        return false;
      }
      const custom =
        item.getState().custom ??
        (row.remoteId === undefined
          ? undefined
          : listAdapter.createdCustom(row.remoteId));
      try {
        await item.updateCustom({
          ...custom,
          archivedAt: new Date().toISOString(),
        });
        return true;
      } catch (error) {
        if (!isApiRequestError(error))
          logger.error('[web-shell] thread archive failed', {
            threadId: row.id,
            ...describeApiError(error),
          });
        return false;
      }
    },
    [aui, listAdapter],
  );
}

/** The notice MC-5 «archived» with "Restore", held for HO-05's time. */
export function useArchivedNotice(): (
  title: string | undefined,
  onRestore: () => void,
) => void {
  const t = useTranslations('shell.thread');
  return useCallback(
    (title, onRestore) => {
      toast(t('archived', { title: title ?? t('untitled') }), {
        duration: ARCHIVE_NOTICE_MS,
        action: { label: t('restore'), onClick: onRestore },
      });
    },
    [t],
  );
}
