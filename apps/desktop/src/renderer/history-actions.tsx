import { useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
import {
  eachOf,
  threadRefusal,
  type Mark,
  type ThreadListEntry,
} from '@overture-os/client';
import type {
  ForkRequest,
  NotificationLevel,
  ThreadSummary,
} from '@overture-os/contracts';
import { DeleteThreadDialog, useThreadTransferErrors } from '@overture-os/ui';

export function useHistoryActions(
  toasterId: string,
  refresh: () => Promise<void>,
  openCreated: (thread: ThreadSummary) => void,
  deleted: (id: string) => void,
  changeArchive: (id: string, archived: boolean) => Promise<void>,
  archiveChanged: () => void,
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

  async function remove(id: string, quiet = false) {
    try {
      await window.desktop.deleteThread(id);
    } catch (error) {
      if (threadRefusal(error)?.code !== 'THREAD_NOT_FOUND') {
        if (!quiet) toast.error(t('thread.deleteFailed'), options);
        return false;
      }
    }
    deleted(id);
    if (!quiet) {
      toast(t('thread.deleted'), options);
      await refresh();
    }
    return true;
  }

  function setMark(id: string, mark: Mark) {
    return mark === 'read'
      ? window.desktop.markSeen(id)
      : window.desktop.markUnread(id);
  }

  function mark(id: string, value: Mark) {
    return save(() => setMark(id, value), t('thread.markFailed'));
  }

  function notifyLevel(id: string, level: NotificationLevel | null) {
    return save(
      () => window.desktop.setNotificationLevel(id, level),
      t('thread.notificationsFailed'),
    );
  }

  async function selected<Entry extends ThreadListEntry>(
    entries: readonly Entry[],
    change: (id: string) => Promise<boolean | void>,
  ) {
    const done = await eachOf(entries, async (entry) => {
      if (entry.remoteId === undefined) return false;
      try {
        return (await change(entry.remoteId)) !== false;
      } catch {
        return false;
      }
    });
    if (done.length) await refresh();
    return done;
  }

  async function archiveSelected<Entry extends ThreadListEntry>(
    entries: readonly Entry[],
    archived: boolean,
  ) {
    const done = await selected(entries, (id) => changeArchive(id, archived));
    if (done.length) archiveChanged();
    return done;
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

  async function fork(
    id: string,
    body?: ForkRequest,
    enter?: (thread: ThreadSummary) => void,
  ) {
    try {
      const thread = await window.desktop.forkThread(id, body);
      (enter ?? openCreated)(thread);
      if (!enter)
        toast(
          announce('forkOpened', {
            title: thread.title ?? t('thread.untitled'),
          }),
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
    mark,
    notifyLevel,
    selection: {
      archive: <Entry extends ThreadListEntry>(entries: readonly Entry[]) =>
        archiveSelected(entries, true),
      restore: <Entry extends ThreadListEntry>(entries: readonly Entry[]) =>
        archiveSelected(entries, false),
      delete: async (entries: readonly ThreadListEntry[]) =>
        entries.length -
        (await selected(entries, (id) => remove(id, true))).length,
      mark: async (entries: readonly ThreadListEntry[], value: Mark) =>
        entries.length -
        (await selected(entries, (id) => setMark(id, value))).length,
    },
    rename,
    regenerate,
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
