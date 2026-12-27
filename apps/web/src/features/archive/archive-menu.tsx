'use client';

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@overture-os/ui';
import { MoreHorizontalIcon, Trash2Icon } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { ExportThreadItem } from '@/components/export-thread';
import { CopyThreadLinkItem, MENU_ROW } from '@/components/thread-menu';

export function ArchiveMenu({
  threadId,
  title,
  onRequestDelete,
}: {
  threadId: string;
  title: string | null;
  onRequestDelete: () => void;
}) {
  const t = useTranslations('shell');
  const label = title ?? t('thread.untitled');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('archive.actions', { title: label })}
            className="data-popup-open:bg-state-active"
          />
        }
      >
        <MoreHorizontalIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-45">
        <ExportThreadItem threadId={threadId} title={title} />
        <CopyThreadLinkItem threadId={threadId} />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onClick={onRequestDelete}
          className={MENU_ROW}
        >
          <Trash2Icon aria-hidden />
          {t('archive.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
