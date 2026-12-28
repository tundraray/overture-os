'use client';
import { useEffect } from 'react';
import { useTranslations } from 'use-intl';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import type { EditDrafts } from './edit-drafts';
/** A cancelled edit outlives the document body while the confirmation offers to bring it back. */
export function CancelledDocumentEdits({
  editDrafts,
  place,
  toasterId,
}: {
  editDrafts: EditDrafts;
  place?: string | number | null;
  toasterId?: string;
}) {
  const cancelled = useStore(editDrafts, (state) => state.cancelled);
  useEffect(
    () => () => {
      for (const key of Object.keys(editDrafts.getState().cancelled))
        editDrafts.dropCancelled(key);
    },
    [place, editDrafts],
  );
  return Object.keys(cancelled).map((key) => (
    <CancelledEdit
      key={key}
      draftKey={key}
      editDrafts={editDrafts}
      toasterId={toasterId}
    />
  ));
}

/** One notice: it and its edit go together, whichever goes first. */
function CancelledEdit({
  draftKey,
  editDrafts,
  toasterId,
}: {
  draftKey: string;
  editDrafts: EditDrafts;
  toasterId?: string;
}) {
  const t = useTranslations('agents.documents.editor');
  useEffect(() => {
    // A notice taken off here says so a moment later, when another edit may already stand under the key.
    let current = true;
    const drop = (): void => {
      if (current) editDrafts.dropCancelled(draftKey);
    };
    const notice = toast(t('cancelled'), {
      toasterId,
      action: {
        label: t('bringBack'),
        onClick: () => {
          // The text is on the page before focus goes to it; with the tab off the screen focus stays.
          flushSync(() => editDrafts.bringBack(draftKey));
          editDrafts.getState().drafts[draftKey]?.editor.view.focus();
        },
      },
      onAutoClose: drop,
      onDismiss: drop,
    });
    return () => {
      current = false;
      toast.dismiss(notice);
    };
  }, [editDrafts, draftKey, t, toasterId]);
  return null;
}
