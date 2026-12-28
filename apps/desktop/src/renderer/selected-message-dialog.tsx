import { useTranslations } from 'use-intl';
import { threadRefusal } from '@overture-os/client';
import {
  SendToSelectedDialog,
  firstMessageRefusal,
  type SelectedDialogProps,
} from '@overture-os/ui';

export function SelectedMessageDialog({
  draft,
  onDraftChange,
  toasterId,
  reload,
  ...props
}: SelectedDialogProps & {
  draft: string;
  onDraftChange: (draft: string) => void;
  toasterId: string;
  reload: () => Promise<void>;
}) {
  const t = useTranslations('shell');
  const errors = useTranslations('errors');
  const chat = useTranslations('chat');

  function refusalText(cause: unknown) {
    const refusal = threadRefusal(cause);
    if (refusal?.code === 'THREAD_NOT_FOUND') return t('thread.deleted');
    return (
      (refusal && firstMessageRefusal(errors, refusal)) ?? chat('sendFailed')
    );
  }

  return (
    <SendToSelectedDialog
      {...props}
      draft={draft}
      onDraftChange={onDraftChange}
      toasterId={toasterId}
      send={async (row, text) => {
        await window.desktop.sendThreadMessage(row.remoteId, text, row.sendKey);
        void reload();
      }}
      refusalText={refusalText}
    />
  );
}
