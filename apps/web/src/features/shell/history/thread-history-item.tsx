'use client';

import {
  ThreadHistoryItem as SharedItem,
  type ThreadHistoryItemProps as SharedProps,
  DropdownMenuItem,
  DropdownMenuSeparator,
  MENU_ROW,
  useSidebar,
} from '@overture-os/ui';
import { Columns2Icon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  focusShellTarget,
  isFinePointer,
  shellTargetElement,
} from '@/lib/focus';
import { threadPath } from '@/lib/shell-route';
import { ShellLink } from '@/components/shell-link';
import { selectedPillElement } from '@/features/shell/workspace/workspace-panel';
import {
  BrowserNotificationAction,
  type RowNotifications,
} from '../notifications/thread-notifications-menu';
import { useCopyThreadLink } from '@/components/thread-menu';
import { useExportThread } from '@/components/export-thread';

export type ThreadHistoryItemProps = Omit<
  SharedProps,
  'notifications' | 'onOpen' | 'onCopyLink' | 'onExport'
> & {
  notifications: RowNotifications;
  onOpenBeside: (opener: HTMLElement | null) => void;
};

export function ThreadHistoryItem({
  notifications,
  onOpenBeside,
  ...props
}: ThreadHistoryItemProps) {
  const { entry, isActive } = props;
  const remoteId = entry.remoteId;
  const opensBeside = !isActive && remoteId !== undefined;
  const { isMobile, setOpenMobile } = useSidebar();
  const t = useTranslations('shell.thread');
  const copy = useCopyThreadLink();
  const exportThread = useExportThread();
  return (
    <SharedItem
      {...props}
      target={
        remoteId === undefined ? (
          <div />
        ) : (
          <ShellLink href={threadPath(remoteId)} />
        )
      }
      onOpen={(event) => {
        if (isMobile) {
          setOpenMobile(false);
          focusShellTarget('page-title');
        } else if (event.detail !== 0)
          focusShellTarget(isFinePointer() ? 'composer' : 'page-title');
      }}
      notifications={{
        ...notifications,
        browserAction: notifications.permission !== 'granted' && (
          <BrowserNotificationAction {...notifications} />
        ),
      }}
      onCopyLink={() => remoteId && void copy(remoteId)}
      onExport={() => remoteId && void exportThread(remoteId, entry.title)}
      forkFocus={() => shellTargetElement('composer')}
      beforeRename={(takeFocus, actionsRef) =>
        opensBeside && (
          <>
            <DropdownMenuItem
              className={MENU_ROW}
              onClick={() => {
                takeFocus(() => selectedPillElement() ?? false);
                // Below 768 px the menu's sheet and the list's drawer close; the panel opens as its shelf.
                if (isMobile) setOpenMobile(false);
                onOpenBeside(actionsRef.current);
              }}
            >
              <Columns2Icon aria-hidden />
              {t('openBeside')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )
      }
    />
  );
}
