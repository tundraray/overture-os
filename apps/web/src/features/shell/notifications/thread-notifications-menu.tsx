'use client';

import {
  DropdownMenuItem,
  MENU_ROW,
  type RowNotifications as SharedNotifications,
} from '@overture-os/ui';
import { ACCOUNT_PATH } from '@overture-os/contracts';
import { useTranslations } from 'next-intl';
import { NOTIFICATIONS_SECTION_ID } from '@/lib/shell-route';
import { ShellLink } from '@/components/shell-link';
import type { NotificationPermissionState } from '@/lib/shell/notifications-store';

export type RowNotifications = SharedNotifications & {
  permission: NotificationPermissionState;
  onEnable: () => void;
};

export function BrowserNotificationAction({
  permission,
  onEnable,
}: Pick<RowNotifications, 'permission' | 'onEnable'>) {
  const t = useTranslations('shell.thread');
  if (permission === 'granted') return null;
  if (permission === 'default')
    return (
      <DropdownMenuItem onClick={onEnable} className={MENU_ROW}>
        {t('enableInBrowser')}
      </DropdownMenuItem>
    );
  return (
    <DropdownMenuItem
      className={MENU_ROW}
      render={
        <ShellLink href={`${ACCOUNT_PATH}#${NOTIFICATIONS_SECTION_ID}`} />
      }
    >
      {t('browserBlocked')}
    </DropdownMenuItem>
  );
}
