'use client';

import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import {
  adminLibraryTabPath,
  LIBRARY_PATH,
  libraryClientOf,
  spacePath,
  type EditorMode,
} from '@overture-os/client';
import type { RecordKind, RecordSummary } from '@overture-os/contracts';

import { useAppPlatform } from '../../app-platform';
import { ConfirmDialog } from '../../confirm-dialog';
import { SCREEN_EDIT } from '../../documents/leave-guard';
import { shellTargetElement } from '../../focus';
import { FormError } from '../../form-feedback';
import { useShellServices } from '../../lib/shell/shell-services';
import { useFollowUp } from '../../lib/shell/use-follow-up';
import { failedText } from '../../server-text';

import { useRecordAction } from './record-action';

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
   * to the record's list — the library, "Space" for an app, or the panel's tab "System" in mode `system`.
   */
  leaveToList?: boolean;
  /** After a successful delete: a list not fed by `libraryIndex` re-reads itself. */
  onDeleted?: () => void;
};

/** The list a deleted record's page leaves to. */
function listPathOf(kind: RecordKind, mode: EditorMode): string {
  if (mode === 'system') return adminLibraryTabPath('system');
  return kind === 'app' ? spacePath() : LIBRARY_PATH;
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
  const recordAction = useRecordAction();
  const { libraryIndex, leaveGuard } = useShellServices();
  const t = useTranslations('errors');
  const tLibrary = useTranslations('library');
  const { navigate } = useAppPlatform();
  const followUp = useFollowUp();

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
    if (leaveToList)
      followUp(() => {
        leaveGuard.release(SCREEN_EDIT);
        navigate(listPathOf(record.kind, mode), { replace: true });
      });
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
      renderError={(cause) => (
        <FormError>{failedText(t, 'delete', cause)}</FormError>
      )}
      focusAfterConfirm={() => shellTargetElement('page-title')}
    />
  );
}
