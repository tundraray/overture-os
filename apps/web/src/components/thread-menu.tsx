'use client';

import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { threadPath } from '@/lib/shell-route';
import { copyLink } from '@/lib/shell/copy-link';

/** HO-14: the conversation's full address on the clipboard and the notice MC-14 — the menus and the palette. */
export function useCopyThreadLink(): (threadId: string) => Promise<void> {
  const t = useTranslations('shell.link');
  return async (threadId) => {
    if (await copyLink(threadPath(threadId))) toast(t('copied'));
    else toast.error(t('copyFailed'));
  };
}
