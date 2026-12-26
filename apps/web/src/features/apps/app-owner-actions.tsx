'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { RecordSummary } from '@overture-os/contracts';
import { DeleteRecordDialog } from '@/features/library/delete-record-dialog';
import {
  ShareRecordDialog,
  type ShareRecord,
} from '@/features/library/share-dialog';
import { useInChat } from '@/features/library/use-in-chat';

/** An app as its owner's actions read it. */
export type OwnApp = ShareRecord & Pick<RecordSummary, 'canDelete'>;

export type AppOwnerActions = {
  /** A new conversation with the refine template in its message field. */
  refine: () => void;
  share: () => void;
  /** `null` — the viewer may not delete the app. */
  remove: (() => void) | null;
  /** The share and delete dialogs, rendered once next to the controls that open them. */
  dialogs: ReactNode;
};

/**
 * What the owner does to an app from its card and its page: refine it in chat, choose who sees it, delete it. The
 * page leaves to "Space" after the delete; a card only goes.
 */
export function useAppOwnerActions({
  record,
  onShared,
  onDeleted,
  leaveToList = false,
}: {
  record: OwnApp;
  /** The page re-reads the app after a save of who sees it; a card shows none of it. */
  onShared?: () => void;
  /** The card's list takes the app away. */
  onDeleted?: () => void;
  leaveToList?: boolean;
}): AppOwnerActions {
  const t = useTranslations('apps');
  const inChat = useInChat();
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  return {
    refine: () => inChat({ text: t('refineTemplate', { name: record.name }) }),
    share: () => setSharing(true),
    remove: record.canDelete ? () => setDeleting(true) : null,
    dialogs: (
      <>
        <ShareRecordDialog
          record={record}
          open={sharing}
          onOpenChange={setSharing}
          onSaved={() => onShared?.()}
        />
        {record.canDelete && (
          <DeleteRecordDialog
            record={record}
            open={deleting}
            onOpenChange={setDeleting}
            leaveToList={leaveToList}
            onDeleted={onDeleted}
          />
        )}
      </>
    ),
  };
}
