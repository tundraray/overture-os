'use client';

import { useAui } from '@assistant-ui/react';
import { useCallback } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { describeApiError, isApiRequestError } from '@overture-os/client';

import { useLogger } from '../../../app-platform';
import { useShellServices } from '../../../lib/shell/shell-services';
import { ARCHIVE_NOTICE_MS } from '../../../selection-bar';

/** A list row as the archive needs it: the library's item id and the server id. */
export type ArchivedRow = { id: string; remoteId: string | undefined };

/**
 * "Archive" from the row's menu and the palette: the row's `custom` gets `archivedAt`, the library hides the row at
 * once and the list adapter sends the archive. Resolves false when the server refused: the library shows the row again
 * and the adapter has reported it.
 */
export function useArchiveThread(): (row: ArchivedRow) => Promise<boolean> {
  const logger = useLogger();
  const aui = useAui();
  const { listAdapter } = useShellServices();
  return useCallback(
    async (row) => {
      // The library's item: `updateCustom` returns the list adapter's promise (typed `void`), which settles once the
      // server has answered.
      const item = aui.threads.item({ id: row.id });

      const custom =
        item.getState().custom ??
        (row.remoteId === undefined
          ? undefined
          : listAdapter.createdCustom(row.remoteId));

      try {
        // oxlint-disable-next-line typescript/await-thenable
        await item.updateCustom({
          ...custom,
          archivedAt: new Date().toISOString(),
        });

        return true;
      } catch (error) {
        if (!isApiRequestError(error)) {
          logger.error('[web-shell] thread archive failed', {
            threadId: row.id,
            ...describeApiError(error),
          });
        }

        return false;
      }
    },
    [aui, listAdapter, logger],
  );
}

/** The «archived» notice with "Restore", held for the same time as the selection's. */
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
