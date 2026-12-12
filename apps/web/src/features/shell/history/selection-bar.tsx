'use client';

import { useRef, useState, type ReactNode } from 'react';
import {
  ArchiveIcon,
  MailIcon,
  MailOpenIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { logger } from '@/lib/logger';
import type { ThreadListEntry } from './group-threads';
import type { Mark, MarkItems } from './mark-items';
import { ARCHIVE_NOTICE_MS } from './use-archive-thread';

/**
 * What the panel does with the selected rows (read-marks KD-7): each is the row menu's action for every row, all
 * requests at once; each resolves once all have answered and never rejects — a refusal is a row it leaves out.
 */
export type SelectionActions = {
  /** The mark items of a row, as its menu shows them: a mark applies only to the rows that offer it. */
  marksOf: (entry: ThreadListEntry) => MarkItems;
  /** Resolves with the rows the server archived. */
  archive: (entries: readonly ThreadListEntry[]) => Promise<ThreadListEntry[]>;
  /** Takes the rows out of the archive, re-reads page 1 once and resolves with the rows that came back. */
  restore: (entries: readonly ThreadListEntry[]) => Promise<ThreadListEntry[]>;
  /** Resolves with the number of rows not deleted. */
  delete: (entries: readonly ThreadListEntry[]) => Promise<number>;
  /** Resolves with the number of rows not marked. */
  mark: (entries: readonly ThreadListEntry[], mark: Mark) => Promise<number>;
};

type SelectionBarProps = {
  /** The selected rows in the list's order; never empty. */
  entries: readonly ThreadListEntry[];
  actions: SelectionActions;
  /** Takes the selection off: after an action's outcome, or "Clear selection". */
  onClear: () => void;
  /** "Archive" or "Delete" is about to remove these rows: the list picks what takes focus once they are gone. */
  onRemoving: (entries: readonly ThreadListEntry[]) => void;
  /** "Restore" brought these rows back: the first one's link takes focus. */
  onRestored: (entry: ThreadListEntry) => void;
};

const threadIdsOf = (entries: readonly ThreadListEntry[]): string[] =>
  entries.flatMap((entry) =>
    entry.remoteId === undefined ? [] : [entry.remoteId],
  );

/**
 * The selection panel above the list (read-marks KD-6, KD-7): the number of selected rows and five icon buttons, their
 * names in the tooltip and `aria-label` so the panel fits 360 px. The buttons are busy while an action's requests run;
 * its outcome is one notice and takes the selection off.
 */
export function SelectionBar({
  entries,
  actions,
  onClear,
  onRemoving,
  onRestored,
}: SelectionBarProps) {
  const t = useTranslations('shell.thread');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const readable = entries.filter((entry) => actions.marksOf(entry).read);
  const unreadable = entries.filter((entry) => actions.marksOf(entry).unread);

  const report = (
    action: string,
    targets: readonly ThreadListEntry[],
    failed: number,
  ): void => {
    logger.info('[web-shell] selection action done', {
      action,
      count: targets.length,
      threadIds: threadIdsOf(targets),
      failed,
    });
  };

  const run = async (
    action: string,
    targets: readonly ThreadListEntry[],
    work: () => Promise<number>,
  ): Promise<void> => {
    setBusy(true);
    const failed = await work();
    setBusy(false);
    report(action, targets, failed);
    if (failed > 0) toast.error(t('selection.changeFailed', { count: failed }));
    onClear();
  };

  const restore = async (archived: ThreadListEntry[]): Promise<void> => {
    const restored = await actions.restore(archived);
    const failed = archived.length - restored.length;
    report('restore', archived, failed);
    if (failed > 0) toast.error(t('selection.changeFailed', { count: failed }));
    const first = restored[0];
    if (first !== undefined) onRestored(first);
  };

  const archive = async (): Promise<void> => {
    onRemoving(entries);
    setBusy(true);
    const archived = await actions.archive(entries);
    setBusy(false);
    const failed = entries.length - archived.length;
    report('archive', entries, failed);
    onClear();
    if (archived.length === 0) {
      toast.error(t('selection.changeFailed', { count: failed }));
      return;
    }
    toast(t('selection.archived', { count: archived.length }), {
      description:
        failed > 0 ? t('selection.changeFailed', { count: failed }) : undefined,
      duration: ARCHIVE_NOTICE_MS,
      action: {
        label: t('restore'),
        onClick: () => void restore(archived),
      },
    });
  };

  return (
    <div className="sticky top-0 z-10 flex items-center gap-1 border-b border-sidebar-border bg-sidebar px-2 py-1">
      <p role="status" className="min-w-0 flex-1 truncate px-1 text-caption">
        {t('selection.count', { count: entries.length })}
      </p>
      <BarButton
        label={t('selection.archive')}
        disabled={busy}
        onClick={() => void archive()}
      >
        <ArchiveIcon aria-hidden />
      </BarButton>
      <BarButton
        label={t('selection.delete')}
        disabled={busy}
        onClick={() => setConfirmDelete(true)}
      >
        <Trash2Icon aria-hidden />
      </BarButton>
      <BarButton
        label={t('selection.markRead')}
        disabled={busy || readable.length === 0}
        onClick={() =>
          void run('markRead', readable, () => actions.mark(readable, 'read'))
        }
      >
        <MailOpenIcon aria-hidden />
      </BarButton>
      <BarButton
        label={t('selection.markUnread')}
        disabled={busy || unreadable.length === 0}
        onClick={() =>
          void run('markUnread', unreadable, () =>
            actions.mark(unreadable, 'unread'),
          )
        }
      >
        <MailIcon aria-hidden />
      </BarButton>
      <BarButton label={t('selection.clear')} disabled={busy} onClick={onClear}>
        <XIcon aria-hidden />
      </BarButton>
      <DeleteSelectedDialog
        open={confirmDelete}
        count={entries.length}
        onOpenChange={setConfirmDelete}
        onConfirm={() => {
          onRemoving(entries);
          void run('delete', entries, () => actions.delete(entries));
        }}
      />
    </div>
  );
}

function BarButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * One confirmation for the whole selection, with the buttons of DLG-01; "Cancel" is the default action. After "Delete"
 * the list moves focus once the rows are gone, so the dialog hands it back nowhere.
 */
function DeleteSelectedDialog({
  open,
  count,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  count: number;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const t = useTranslations('shell');
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmed = useRef(false);
  const returnFocus = (): boolean => {
    const cancelled = !confirmed.current;
    confirmed.current = false;
    return cancelled;
  };
  return (
    <AlertDialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <AlertDialogContent initialFocus={cancelRef} finalFocus={returnFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t('thread.selection.deleteTitle', { count })}
          </AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancelRef}>
            {t('deleteDialog.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              confirmed.current = true;
              onConfirm();
              onOpenChange(false);
            }}
          >
            {t('deleteDialog.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
