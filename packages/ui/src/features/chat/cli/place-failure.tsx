'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { cliNameOf } from '@overture-os/client';

import type { PlaceError } from './cli-place';
import { NewChatButton } from './cli-reply-error';

/** Why the computer did not let a message go, and in a started conversation the way on: its folder cannot change. */
export function PlaceFailure({
  error: { place, executor, folder },
  started,
}: {
  error: PlaceError;
  started: boolean;
}): ReactNode {
  const t = useTranslations('errors.cliFailure');
  const tCli = useTranslations('chat.cli');
  if (place.status === 'file_not_saved') {
    return tCli('fileNotSaved', { file: place.file, reason: place.reason });
  }

  const unavailable =
    folder === null ? t('folder_unavailable') : t('folderAt', { path: folder });

  if (!started) {
    return place.status === 'folder_not_chosen'
      ? t('folder_not_chosen', { cli: cliNameOf(executor) })
      : unavailable;
  }

  return (
    <>
      {unavailable} {t('folderStep')} <NewChatButton />
    </>
  );
}
