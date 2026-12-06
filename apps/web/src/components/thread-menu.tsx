'use client';

import { LinkIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { threadPath } from '@/lib/shell-route';
import { copyLink } from '@/lib/shell/copy-link';

/** A row of a conversation's «⋯» menu and of its submenus: 44 px under a coarse pointer (foundations.md, the touch target). */
export const MENU_ROW = 'touch:min-h-10';

/** Marks a thread link: ↑/↓/Home/End of the list move focus between these elements. */
export const THREAD_LINK_ATTRIBUTE = 'data-thread-link';

/** HO-14: the conversation's full address on the clipboard and the notice MC-14 — the menus and the palette. */
export function useCopyThreadLink(): (threadId: string) => Promise<void> {
  const t = useTranslations('shell.link');
  return async (threadId) => {
    if (await copyLink(threadPath(threadId))) toast(t('copied'));
    else toast.error(t('copyFailed'));
  };
}

/** HO-14 "Copy link" in the row's menu; the archive row's menu too. */
export function CopyThreadLinkItem({ threadId }: { threadId: string }) {
  const t = useTranslations('shell.link');
  const copy = useCopyThreadLink();
  return (
    <DropdownMenuItem className={MENU_ROW} onClick={() => void copy(threadId)}>
      <LinkIcon aria-hidden />
      {t('copy')}
    </DropdownMenuItem>
  );
}
