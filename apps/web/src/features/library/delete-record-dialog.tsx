'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { RecordSummary } from '@overture-os/contracts';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useShellServices } from '@/features/shell/shell-actions';
import { SCREEN_EDIT } from '@/features/shell/leave-guard';
import { libraryApi } from '@/features/library/library-api';
import { deleteFailed } from '@/features/library/library-errors';
import { recordAction } from '@/features/library/record-action';
import { libraryPath } from '@/lib/shell-route';

/** What the dialog reads of a record: a library row and a record page both fit. */
export type DeleteRecord = Pick<RecordSummary, 'id' | 'kind' | 'name'>;

export type DeleteRecordDialogProps = {
  record: DeleteRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The editor and the record page: after the deletion their unsaved hold is dropped and the shell goes to the library. */
  leaveToLibrary?: boolean;
  /** After a successful delete: a list not fed by `libraryIndex` re-reads itself. */
  onDeleted?: () => void;
};

/**
 * LB-04: confirms deleting the viewer's own record, or a plugin its lead deletes (plugins MC-24). One `DELETE` through `recordAction`; then `libraryIndex`
 * is re-read (the row goes), the notice of MC-5 shows, and focus moves to the page title because the control
 * that opened the dialog is gone. A refusal stays in the dialog.
 */
export function DeleteRecordDialog({
  record,
  open,
  onOpenChange,
  leaveToLibrary = false,
  onDeleted,
}: DeleteRecordDialogProps) {
  const { libraryIndex, leaveGuard } = useShellServices();
  const t = useTranslations('errors');
  const tLibrary = useTranslations('library');
  const router = useRouter();

  async function remove(): Promise<void> {
    await recordAction(
      {
        recordId: record.id,
        kind: record.kind,
        action: 'delete',
        version: null,
      },
      () => libraryApi.remove(record.id),
    );
    void libraryIndex.refresh();
    toast.success(tLibrary('delete.deleted', { kind: record.kind }));
    onDeleted?.();
    if (leaveToLibrary) {
      leaveGuard.release(SCREEN_EDIT);
      router.push(libraryPath());
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={tLibrary('delete.title', {
        name: record.name,
        kind: record.kind,
      })}
      body={tLibrary('delete.onlyYou', { kind: record.kind })}
      confirmLabel={tLibrary('delete.confirm')}
      onConfirm={remove}
      // `recordAction` has logged the refusal.
      refusalText={(cause) => deleteFailed(t, cause)}
      focusTitleAfterConfirm
    />
  );
}
