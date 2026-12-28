'use client';

import { Button } from './button';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './alert-dialog';
import { useId, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  ArchiveIcon,
  MailIcon,
  MailOpenIcon,
  SendIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';

import {
  messageRecipientsOf,
  type ThreadListEntry,
  type Mark,
  type MarkItems,
  type MessageRecipients,
} from '@overture-os/client';

/** Duration of the archive notice with the Restore action (HO-05). */
export const ARCHIVE_NOTICE_MS = 6000;

/**
 * What the panel does with the selected rows (read-marks KD-7): each is the row menu's action for every row, all
 * requests at once; each resolves once all have answered and never rejects — a refusal is a row it leaves out.
 */
export type SelectionActions<Entry extends ThreadListEntry = ThreadListEntry> =
  {
    /** The mark items of a row, as its menu shows them: a mark applies only to the rows that offer it. */
    marksOf: (entry: Entry) => MarkItems;
    /** Resolves with the rows the server archived. */
    archive: (entries: readonly Entry[]) => Promise<Entry[]>;
    /** Takes the rows out of the archive, re-reads page 1 once and resolves with the rows that came back. */
    restore: (entries: readonly Entry[]) => Promise<Entry[]>;
    /** Resolves with the number of rows not deleted. */
    delete: (entries: readonly Entry[]) => Promise<number>;
    /** Resolves with the number of rows not marked. */
    mark: (entries: readonly Entry[], mark: Mark) => Promise<number>;
  };

export type SelectionReport = {
  action: string;
  count: number;
  threadIds: string[];
  failed: number;
  durationMs?: number;
};

type SelectionBarProps<Entry extends ThreadListEntry> = {
  /** The selected rows in the list's order; never empty. */
  entries: readonly Entry[];
  actions: SelectionActions<Entry>;
  toasterId?: string | undefined;
  onReport?: ((details: SelectionReport) => void) | undefined;
  /** "Send message": the list opens its dialog, which outlives the panel. */
  onSendMessage: (selected: MessageRecipients) => void;
  /** The "Send message" button: focus returns to it from a dialog that sent nothing. */
  sendButtonRef: Ref<HTMLButtonElement>;
  /** Takes the selection off: after an action's outcome, or "Clear selection". */
  onClear: () => void;
  /** "Archive" or "Delete" is about to remove these rows: the list picks what takes focus once they are gone. */
  onRemoving: (entries: readonly Entry[]) => (removedCount: number) => void;
  /** "Restore" brought these rows back: the first one's link takes focus. */
  onRestored: (entry: Entry) => void;
};

const threadIdsOf = (entries: readonly ThreadListEntry[]): string[] =>
  entries.flatMap((entry) =>
    entry.remoteId === undefined ? [] : [entry.remoteId],
  );

/**
 * The selection panel above the list: the number of selected rows and six icon buttons, their names in the tooltip and
 * `aria-label`; where one line has no room for the whole number, the buttons take a second one. The buttons are busy
 * while an action's requests run; its outcome is one notice and takes the selection off.
 */
export function SelectionBar<Entry extends ThreadListEntry>({
  entries,
  actions,
  toasterId,
  onReport,
  onSendMessage,
  sendButtonRef,
  onClear,
  onRemoving,
  onRestored,
}: SelectionBarProps<Entry>) {
  const t = useTranslations('shell.thread');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const readable = entries.filter((entry) => actions.marksOf(entry).read);
  const unreadable = entries.filter((entry) => actions.marksOf(entry).unread);
  const messaged = messageRecipientsOf(entries);

  const report = (
    action: string,
    targets: readonly Entry[],
    failed: number,
  ): void => {
    onReport?.({
      action,
      count: targets.length,
      threadIds: threadIdsOf(targets),
      failed,
    });
  };

  const run = async (
    action: string,
    targets: readonly Entry[],
    work: () => Promise<number>,
  ): Promise<void> => {
    setBusy(true);
    const failed = await work();
    setBusy(false);
    report(action, targets, failed);
    if (failed > 0)
      toast.error(t('selection.changeFailed', { count: failed }), {
        toasterId,
      });
    onClear();
  };

  const restore = async (archived: Entry[]): Promise<void> => {
    const restored = await actions.restore(archived);
    const failed = archived.length - restored.length;
    report('restore', archived, failed);
    if (failed > 0)
      toast.error(t('selection.changeFailed', { count: failed }), {
        toasterId,
      });
    const first = restored[0];
    if (first !== undefined) onRestored(first);
  };

  const archive = async (): Promise<void> => {
    const afterRemoval = onRemoving(entries);
    setBusy(true);
    const archived = await actions.archive(entries);
    setBusy(false);
    afterRemoval(archived.length);
    const failed = entries.length - archived.length;
    report('archive', entries, failed);
    onClear();
    if (archived.length === 0) {
      toast.error(t('selection.changeFailed', { count: failed }), {
        toasterId,
      });
      return;
    }
    toast(t('selection.archived', { count: archived.length }), {
      description:
        failed > 0 ? t('selection.changeFailed', { count: failed }) : undefined,
      toasterId,
      duration: ARCHIVE_NOTICE_MS,
      action: {
        label: t('restore'),
        onClick: () => void restore(archived),
      },
    });
  };

  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-1 border-b border-sidebar-border bg-sidebar px-2 py-1">
      <p role="status" className="flex-1 px-1 text-caption whitespace-nowrap">
        {t('selection.count', { count: entries.length })}
      </p>
      <div className="flex gap-0.5">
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
        <BarButton
          ref={sendButtonRef}
          label={t('selection.sendMessage')}
          disabled={busy || messaged.recipients.length === 0}
          blockedReason={
            messaged.recipients.length === 0 && messaged.trainings > 0
              ? t('selection.onlyTrainings')
              : undefined
          }
          onClick={() => onSendMessage(messaged)}
        >
          <SendIcon aria-hidden />
        </BarButton>
        <BarButton
          label={t('selection.clear')}
          disabled={busy}
          onClick={onClear}
        >
          <XIcon aria-hidden />
        </BarButton>
      </div>
      <DeleteSelectedDialog
        open={confirmDelete}
        count={entries.length}
        onOpenChange={setConfirmDelete}
        onConfirm={() => {
          const afterRemoval = onRemoving(entries);
          void run('delete', entries, async () => {
            const failed = await actions.delete(entries);
            afterRemoval(entries.length - failed);
            return failed;
          });
        }}
      />
    </div>
  );
}

function BarButton({
  ref,
  label,
  disabled,
  blockedReason,
  onClick,
  children,
}: {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  disabled: boolean;
  /** Why the button is unavailable: it then stays in the Tab order and tells it in the tooltip and the description. */
  blockedReason?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const reasonId = useId();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            ref={ref}
            variant="ghost"
            size="icon-sm"
            className="aria-disabled:opacity-50"
            aria-label={label}
            aria-describedby={blockedReason && reasonId}
            disabled={disabled}
            focusableWhenDisabled={blockedReason !== undefined}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      {blockedReason !== undefined && (
        <span id={reasonId} className="sr-only">
          {blockedReason}
        </span>
      )}
      <TooltipContent>{blockedReason ?? label}</TooltipContent>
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
          <AlertDialogDescription>
            {t('deleteDialog.itemsStay', { count })}
          </AlertDialogDescription>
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
