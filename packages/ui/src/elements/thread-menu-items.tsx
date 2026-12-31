'use client';

import { FileDownIcon, LinkIcon, Trash2Icon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import { cn } from '../lib';

import { DropdownMenuItem, MENU_ROW } from './dropdown-menu';

/** The menu items a conversation's row has both in the history and in the archive. */
export function CopyThreadLinkItem({ onClick }: { onClick: () => void }) {
  const t = useTranslations('shell.link');
  return (
    <DropdownMenuItem className={MENU_ROW} onClick={onClick}>
      <LinkIcon aria-hidden />
      {t('copy')}
    </DropdownMenuItem>
  );
}

export function ExportThreadItem({ onClick }: { onClick: () => void }) {
  const t = useTranslations('shell.export');
  return (
    <DropdownMenuItem className={MENU_ROW} onClick={onClick}>
      <FileDownIcon aria-hidden />
      {t('action')}
    </DropdownMenuItem>
  );
}

export function DeleteThreadItem({ onClick }: { onClick: () => void }) {
  const t = useTranslations('shell.thread');
  return (
    <DropdownMenuItem
      variant="destructive"
      onClick={onClick}
      className={cn(
        MENU_ROW,
        'data-highlighted:bg-destructive data-highlighted:text-destructive-foreground data-highlighted:*:[svg]:text-destructive-foreground',
      )}
    >
      <Trash2Icon aria-hidden />
      {t('delete')}
    </DropdownMenuItem>
  );
}
