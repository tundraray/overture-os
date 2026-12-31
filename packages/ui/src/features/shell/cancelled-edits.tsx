'use client';

import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { parseShellRoute } from '@overture-os/client';

import { useAppPath } from '../../app-platform';
import type { EditDrafts } from '../../documents/edit-drafts';
import { useShellServices } from '../../lib/shell/shell-services';

/**
 * The notices of cancelled edits of documents. They stand in the shell, not in the document's view, so an edit can be
 * brought back while another tab is selected or the panel is hidden; leaving the conversation or the document's page drops the edits.
 */
export function CancelledEdits() {
  const route = parseShellRoute(useAppPath());

  const place =
    route.kind === 'chat'
      ? route.threadId
      : route.kind === 'project'
        ? route.projectId
        : route.kind === 'document'
          ? route.documentId
          : undefined;

  const { editDrafts } = useShellServices();
  const cancelled = useStore(editDrafts, (state) => state.cancelled);

  useEffect(
    () => () => {
      for (const key of Object.keys(editDrafts.getState().cancelled)) {
        editDrafts.dropCancelled(key);
      }
    },
    [place, editDrafts],
  );

  return Object.keys(cancelled).map((key) => (
    <CancelledEdit key={key} draftKey={key} editDrafts={editDrafts} />
  ));
}

/** One notice: it and its edit go together, whichever goes first. */
function CancelledEdit({
  draftKey,
  editDrafts,
}: {
  draftKey: string;
  editDrafts: EditDrafts;
}) {
  const t = useTranslations('agents.documents.editor');

  useEffect(() => {
    // A notice taken off here says so a moment later, when another edit may already stand under the key.
    let current = true;

    const drop = (): void => {
      if (current) editDrafts.dropCancelled(draftKey);
    };

    const notice = toast(t('cancelled'), {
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
  }, [editDrafts, draftKey, t]);

  return null;
}
