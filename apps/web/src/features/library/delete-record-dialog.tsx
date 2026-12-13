'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { RecordKind, RecordSummary } from '@overture-os/contracts';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useShellServices } from '@/lib/shell/shell-services';
import { SCREEN_EDIT } from '@/lib/shell/leave-guard';
import { libraryClientOf } from '@/features/library/library-api';
import { failedText } from '@/i18n/server-text';
import { recordAction } from '@/features/library/record-action';
import { adminLibraryTabPath, appsPath, libraryPath } from '@/lib/shell-route';
import type { EditorMode } from './agent-fields';

/** What the dialog reads of a record: a library row and a record page both fit. */
export type DeleteRecord = Pick<RecordSummary, 'id' | 'kind' | 'name'>;

export type DeleteRecordDialogProps = {
  record: DeleteRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `system` — the administrator deletes a system record he created, in the panel (deep-agents DA-14). */
  mode?: EditorMode;
  /**
   * The editor, the record page and the app page: after the deletion their unsaved hold is dropped and the shell goes
   * to the record's list — the library, "My apps" for an app, or the panel's tab "System" in mode `system`.
   */
  leaveToList?: boolean;
  /** After a successful delete: a list not fed by `libraryIndex` re-reads itself. */
  onDeleted?: () => void;
};

/** The list a deleted record's page leaves to. */
function listPathOf(kind: RecordKind, mode: EditorMode): string {
  if (mode === 'system') return adminLibraryTabPath('system');
  return kind === 'app' ? appsPath() : libraryPath();
}

/**
 * LB-04: confirms deleting the viewer's own record, a plugin its lead deletes (plugins MC-24), or a system record the
 * administrator created (deep-agents DA-14). One `DELETE` through `recordAction`; then `libraryIndex`
 * is re-read (the row goes), the notice of MC-5 shows, and focus moves to the page title because the control
 * that opened the dialog is gone. A refusal stays in the dialog.
 */
export function DeleteRecordDialog({
  record,
  open,
  onOpenChange,
  mode = 'user',
  leaveToList = false,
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
      () => libraryClientOf(mode).remove(record.id),
    );
    void libraryIndex.refresh();
    toast.success(
      tLibrary('delete.deleted', { kind: record.kind, name: record.name }),
    );
    onDeleted?.();
    if (leaveToList) {
      leaveGuard.release(SCREEN_EDIT);
      router.push(listPathOf(record.kind, mode));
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
      refusalText={(cause) => failedText(t, 'delete', cause)}
      focusTitleAfterConfirm
    />
  );
}
