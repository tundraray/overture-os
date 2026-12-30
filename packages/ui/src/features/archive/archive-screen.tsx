'use client';

import { threadPath } from '@overture-os/contracts';
import { useCallback, useRef, useState, type MouseEvent } from 'react';
import type { ThreadSummary } from '@overture-os/contracts';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { describeApiError, isApiRequestError } from '@overture-os/client';
import { ArchiveView, useArchiveRows } from '../../archive-view';
import { ArchiveMenu } from '../../thread-history-row';
import { PageContainer } from '../../page-container';
import { type Page, usePagedResource } from '../../use-resource';
import { useReadErrors } from '../../read-errors';
import { focusShellTarget } from '../../focus';
import { isFinePointer } from '../../use-media-query';
import { ShellLink } from '../../shell-link';
import { useShellServices } from '../../lib/shell/shell-services';
import { useLogger, type AppLogger } from '../../app-platform';
import { DeleteThreadDialog } from '../../lib/shell/delete-thread-dialog';
import { useRestoreFromArchive } from '../../lib/shell/use-restore-from-archive';
import { useCopyThreadLink } from '../../lib/shell/use-copy-thread-link';
import { useExportThread } from '../../lib/shell/use-export-thread';

/** A conversation asked to be deleted from the archive. */
type PendingDelete = { threadId: string; title: string | null };

/** A pointer click focuses the composer or the header, as a conversation link does; Enter leaves focus to the feed. */
function focusAfterOpen(
  event: MouseEvent<HTMLAnchorElement>,
  logger: AppLogger,
): void {
  if (event.detail === 0) return;
  focusShellTarget(isFinePointer() ? 'composer' : 'page-title', logger);
}

/**
 * HO-07: the archive screen of "Chats" in the 1024 px column — its search, the archived conversations last archived
 * first by pages of 20, "Restore" and "Delete" on each, and the states Loading, Empty, Nothing found and Error. It
 * reads on open and after its own change (read-on-open.md); a change on another device shows on the next visit.
 */
export function ArchiveScreen() {
  const logger = useLogger();
  const focusTitle = useCallback(
    () => focusShellTarget('page-title', logger),
    [logger],
  );
  const services = useShellServices();
  const copy = useCopyThreadLink();
  const exportThread = useExportThread();
  const search = services.archiveSearch;
  const restoreFromArchive = useRestoreFromArchive();
  const tThread = useTranslations('shell.thread');
  const loadPage = useCallback(
    async (cursor: string | null): Promise<Page<ThreadSummary>> => {
      const page = await services.apiClient.listArchive(cursor ?? undefined);
      return { items: page.threads, nextCursor: page.nextCursor };
    },
    [services],
  );
  const archive = usePagedResource(
    loadPage,
    'archive',
    'archive',
    useReadErrors(),
  );
  const { rootRef, leaving, removeRow } = useArchiveRows(
    archive,
    search,
    focusTitle,
  );
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(
    null,
  );
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteFinalFocus = useRef<HTMLElement | null>(null);

  const restore = (threadId: string, title: string | null) =>
    removeRow(threadId, async () => {
      if (!(await restoreFromArchive(threadId))) return false;
      toast(tThread('restored', { title: title ?? tThread('untitled') }));
      return true;
    });

  const requestDelete = (
    threadId: string,
    title: string | null,
    opener: HTMLButtonElement | null,
  ): void => {
    deleteFinalFocus.current = opener;
    setPendingDelete({ threadId, title });
    setDeleteOpen(true);
  };

  const confirmDelete = async (): Promise<void> => {
    if (pendingDelete === null) return;
    const { threadId } = pendingDelete;
    deleteFinalFocus.current = null;
    await removeRow(threadId, async () => {
      try {
        // The list adapter's deletion, as from a sidebar row: it shows "Deleted" or the failure and logs it.
        await services.listAdapter.delete(threadId);
        return true;
      } catch (error) {
        if (!isApiRequestError(error))
          logger.error('archive: thread delete failed', {
            threadId,
            ...describeApiError(error),
          });
        return false;
      }
    });
  };

  return (
    <PageContainer variant="wide">
      <div ref={rootRef} className="flex flex-1 flex-col gap-2">
        <ArchiveView
          archive={archive}
          search={search}
          leaving={leaving}
          onRestore={(id, title) => void restore(id, title)}
          link={(entry, open) => (
            <ShellLink
              href={threadPath('id' in entry ? entry.id : entry.threadId)}
              onClick={(event) => {
                open();
                if (!('place' in entry) || entry.place === 'title')
                  focusAfterOpen(event, logger);
              }}
            />
          )}
          menu={(threadId, title) => (
            <ArchiveMenu
              title={title}
              onCopyLink={() => void copy(threadId)}
              onExport={() => void exportThread(threadId, title)}
              onRequestDelete={(opener) =>
                requestDelete(threadId, title, opener)
              }
            />
          )}
        />
      </div>
      {pendingDelete !== null && (
        <DeleteThreadDialog
          open={deleteOpen}
          threadId={pendingDelete.threadId}
          threadTitle={pendingDelete.title ?? tThread('untitled')}
          onConfirm={() => void confirmDelete()}
          onOpenChange={setDeleteOpen}
          finalFocus={deleteFinalFocus}
        />
      )}
    </PageContainer>
  );
}
