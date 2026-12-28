import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  createSearchStore,
  isSearchActive,
  type ChatApi,
} from '@overture-os/client';
import type { ConversationMatch, ThreadSummary } from '@overture-os/contracts';
import {
  ArchiveMenu,
  ArchiveView,
  useArchiveRows,
  type ArchivePages,
  pageColumn,
} from '@overture-os/ui';
import { useDeleteThreadDialog, type HistoryActions } from './history-actions';

type Page = Omit<ArchivePages, 'loadMore' | 'reload'>;

const empty: Page = {
  status: 'loading',
  items: [],
  nextCursor: null,
  loadingMore: false,
  loadMoreError: undefined,
};

export function useRestoreThread(setArchived: ChatApi['setThreadArchived']) {
  const t = useTranslations('shell.thread');
  const [failed, setFailed] = useState(false);
  async function restore(id: string) {
    setFailed(false);
    try {
      await setArchived(id, false);
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  }
  const error = failed && (
    <p role="alert" className="px-2 text-destructive">
      {t('restoreFailed')}
    </p>
  );
  return { restore, error };
}

export function Archive({
  actions,
  revision,
  open,
  openMatch,
  setArchived,
}: {
  actions: HistoryActions;
  revision: number;
  open: (thread: ThreadSummary) => void;
  openMatch: (match: ConversationMatch, onMissing: () => void) => void;
  setArchived: ChatApi['setThreadArchived'];
}) {
  const { restore, error } = useRestoreThread(setArchived);
  const [search] = useState(() =>
    createSearchStore({ api: window.desktop, archived: true }),
  );
  const [page, setPage] = useState(empty);
  const request = useRef(0);

  async function load(cursor?: string) {
    const current = ++request.current;
    setPage((previous) =>
      cursor ? { ...previous, loadingMore: true } : empty,
    );
    try {
      const result = await window.desktop.listArchive(cursor);
      if (current !== request.current) return;
      setPage((previous) => ({
        ...empty,
        status: 'ready',
        items: [...previous.items, ...result.threads],
        nextCursor: result.nextCursor,
      }));
    } catch (error) {
      if (current !== request.current) return;
      setPage((previous) =>
        cursor
          ? { ...previous, loadingMore: false, loadMoreError: error }
          : { ...empty, status: 'error' },
      );
    }
  }

  useEffect(() => {
    void load();
    if (isSearchActive(search.getState())) search.retry();
  }, [revision, search]);
  useEffect(() => search.clear, [search]);

  const archive: ArchivePages = {
    ...page,
    reload: () => void load(),
    loadMore: () => void load(page.nextCursor ?? undefined),
  };
  const { rootRef, leaving, removeRow } = useArchiveRows(archive, search);
  const { dialog, requestDelete } = useDeleteThreadDialog(
    (id) => void removeRow(id, () => actions.remove(id)),
  );
  return (
    <div
      data-slot="page-scroller"
      className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
    >
      <div
        ref={rootRef}
        tabIndex={-1}
        className={
          pageColumn('wide') + ' flex min-h-full flex-col gap-2 pt-2 pb-8'
        }
      >
        {error}
        <ArchiveView
          search={search}
          archive={archive}
          leaving={leaving}
          onRestore={(id) => void removeRow(id, () => restore(id))}
          menu={(id, title) => (
            <ArchiveMenu
              title={title}
              onCopyLink={() => void actions.copyLink(id)}
              onExport={() => void actions.exportFile(id, title)}
              onRequestDelete={(trigger) => requestDelete(id, title, trigger)}
            />
          )}
          link={(entry, mark) => (
            <button
              type="button"
              onClick={() => {
                mark();
                if ('id' in entry) open(entry);
                else openMatch(entry, search.retry);
              }}
            />
          )}
        />
      </div>
      {dialog}
    </div>
  );
}
