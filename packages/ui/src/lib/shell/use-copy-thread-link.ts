'use client';

import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { threadPath } from '@overture-os/contracts';

import { useLogger } from '../../app-platform';

import { copyLink } from './copy-link';

/** The conversation's full address on the clipboard and the notice that says so — the menus and the palette. */
export function useCopyThreadLink(): (threadId: string) => Promise<void> {
  const logger = useLogger();
  const t = useTranslations('shell.link');

  return async (threadId) => {
    if (await copyLink(threadPath(threadId), logger)) toast(t('copied'));
    else toast.error(t('copyFailed'));
  };
}
