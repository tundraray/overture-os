'use client';

import {
  ThreadHistoryItem as SharedItem,
  type ThreadHistoryItemProps as SharedProps,
  useSidebar,
} from '@overture-os/ui';
import {
  focusShellTarget,
  isFinePointer,
  shellTargetElement,
} from '@/lib/focus';
import { threadPath } from '@/lib/shell-route';
import { ShellLink } from '@/components/shell-link';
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
  const { entry } = props;
  const remoteId = entry.remoteId;
  const { isMobile, setOpenMobile } = useSidebar();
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
      onOpenBeside={(opener) => {
        if (isMobile) setOpenMobile(false);
        onOpenBeside(opener);
      }}
    />
  );
}
