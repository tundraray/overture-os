'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { describeApiError, saveBlob } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { useShellServices } from '@/lib/shell/shell-services';
import { ItemShareDialog } from './item-share-dialog';
import { spaceApi, type ItemRef } from './space-api';

/** The viewer's own document, file or picture; `noun` words the texts about it. */
export type OwnItem = ItemRef & {
  title: string;
  noun: 'document' | 'file' | 'image';
};

/** What only the owner does to an item, from its card and its page: share and delete. */
export function useOwnerActions(
  item: OwnItem,
  onDeleted: () => void,
): {
  share: () => void;
  remove: () => void;
  /** The dialogs, drawn once next to the controls that open them. */
  dialogs: ReactNode;
} {
  const t = useTranslations('space.delete');
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { kind, id, title, noun } = item;

  async function remove(): Promise<void> {
    await spaceApi.remove(item);
    logger.info('space: item deleted', { item: kind, id });
    toast.success(t('deleted', { title }));
    onDeleted();
  }

  return {
    share: () => setSharing(true),
    remove: () => setDeleting(true),
    dialogs: (
      <>
        <ItemShareDialog item={item} open={sharing} onOpenChange={setSharing} />
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title={t('title', { title })}
          body={t(noun)}
          confirmLabel={t('confirm')}
          onConfirm={remove}
          refusalText={(cause) => {
            logger.warn('space: item not deleted', {
              item: kind,
              id,
              ...describeApiError(cause),
            });
            return t('failed');
          }}
        />
      </>
    ),
  };
}

/** Saves a document's text as a Markdown file called by its title. */
export const saveDocumentText = (title: string, text: string): void =>
  saveBlob(new Blob([text], { type: 'text/markdown' }), `${title}.md`);

/** Downloads a document that is not on the page: its saved text is read first. */
export function useDocumentDownload(): (
  id: number,
  title: string,
) => Promise<void> {
  const { apiClient } = useShellServices();
  const t = useTranslations('chat.files');
  return async (id, title) => {
    try {
      const { text } = await apiClient.getDocument(id);
      saveDocumentText(title, text);
    } catch (error) {
      logger.warn('space: document not downloaded', {
        id,
        ...describeApiError(error),
      });
      toast.error(t('downloadFailed', { name: title }));
    }
  };
}
