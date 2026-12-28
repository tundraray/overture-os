import { useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { threadRefusal } from '@overture-os/client';
import type {
  ForkRequest,
  ThreadPlaceRequest,
  ThreadSummary,
} from '@overture-os/contracts';
import { DeleteThreadDialog, useThreadTransferErrors } from '@overture-os/ui';

export function useHistoryActions(
  toasterId: string,
  refresh: () => Promise<void>,
  openCreated: (thread: ThreadSummary) => void,
  deleted: (id: string) => void,
) {
  const t = useTranslations('shell');
  const announce = useTranslations('announce');
  const { importRefusal, exportFailure, forkFailure } =
    useThreadTransferErrors();
  const options = { toasterId };

  async function save(change: () => Promise<unknown>, failure: string) {
    try {
      await change();
      await refresh();
      return true;
    } catch {
      toast.error(failure, options);
      return false;
    }
  }

  function rename(id: string, title: string) {
    return save(
      () => window.desktop.renameThread({ threadId: id, title }),
      t('thread.renameFailed'),
    );
  }

  async function regenerate(id: string) {
    const notice = toast.loading(t('thread.titleUpdating'), options);
    try {
      await window.desktop.regenerateTitle(id);
      toast.dismiss(notice);
      await refresh();
    } catch (error) {
      toast.error(t('thread.titleFailed'), { ...options, id: notice });
      if (threadRefusal(error)?.code === 'TITLE_SET_BY_HAND') await refresh();
    }
  }

  function place(id: string, request: ThreadPlaceRequest) {
    return save(
      () => window.desktop.placeThread(id, request),
      t(request.place === 'pinned' ? 'thread.pinFailed' : 'thread.unpinFailed'),
    );
  }

  async function remove(id: string) {
    try {
      await window.desktop.deleteThread(id);
    } catch (error) {
      if (threadRefusal(error)?.code !== 'THREAD_NOT_FOUND') {
        toast.error(t('thread.deleteFailed'), options);
        return false;
      }
    }
    deleted(id);
    toast(t('thread.deleted'), options);
    await refresh();
    return true;
  }

  async function copyLink(id: string) {
    try {
      await window.desktop.copyThreadLink(id);
      toast(t('link.copied'), options);
    } catch {
      toast.error(t('link.copyFailed'), options);
    }
  }

  async function exportFile(id: string, title: string | null) {
    try {
      await window.desktop.exportThread(id, title, t('export.untitled'));
    } catch (error) {
      toast.error(exportFailure(error), options);
    }
  }

  async function importFile() {
    const notice = toast.loading(t('import.status'), options);
    try {
      const thread = await window.desktop.importThread(t('import.titleSuffix'));
      toast.dismiss(notice);
      if (thread) {
        openCreated(thread);
        await refresh();
      }
    } catch (error) {
      toast.error(importRefusal(error) ?? t('import.failed'), {
        ...options,
        id: notice,
      });
    }
  }

  async function fork(id: string, body?: ForkRequest) {
    try {
      const thread = await window.desktop.forkThread(id, body);
      openCreated(thread);
      toast(
        announce('forkOpened', { title: thread.title ?? t('thread.untitled') }),
        options,
      );
      await refresh();
      return true;
    } catch (error) {
      toast.error(forkFailure(error), options);
      return false;
    }
  }

  return {
    rename,
    regenerate,
    place,
    remove,
    copyLink,
    exportFile,
    importFile,
    fork,
  };
}

export type HistoryActions = ReturnType<typeof useHistoryActions>;

async function readHasAgents(id: string) {
  try {
    return (await window.desktop.getThreadAgents(id)).length > 0;
  } catch {
    // The main process logs the read. The confirmation stays available.
    return false;
  }
}

export function useDeleteThreadDialog(onDelete: (id: string) => void) {
  const t = useTranslations('shell.thread');
  const [thread, setThread] = useState<{ id: string; title: string | null }>();
  const [open, setOpen] = useState(false);
  const finalFocus = useRef<HTMLElement | null>(null);

  function requestDelete(
    id: string,
    title: string | null,
    trigger: HTMLElement | null,
  ) {
    finalFocus.current = trigger;
    setThread({ id, title });
    setOpen(true);
  }

  return {
    requestDelete,
    dialog: thread && (
      <DeleteThreadDialog
        open={open}
        threadId={thread.id}
        threadTitle={thread.title ?? t('untitled')}
        readHasAgents={readHasAgents}
        finalFocus={finalFocus}
        onOpenChange={setOpen}
        onConfirm={() => onDelete(thread.id)}
      />
    ),
  };
}
