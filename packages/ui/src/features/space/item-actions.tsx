'use client';

import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import {
  describeApiError,
  saveBlob,
  spaceApi,
  type ItemRef,
} from '@overture-os/client';

import { useLogger } from '../../app-platform';
import { ConfirmDialog } from '../../confirm-dialog';
import { FormError } from '../../form-feedback';
import { useShellServices } from '../../lib/shell/shell-services';

import { ItemShareDialog } from './item-share-dialog';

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
  const logger = useLogger();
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
          renderError={(cause) => {
            logger.warn('space: item not deleted', {
              item: kind,
              id,
              ...describeApiError(cause),
            });

            return <FormError>{t('failed')}</FormError>;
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
  const logger = useLogger();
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
