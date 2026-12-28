'use client';

import { NotificationBell } from '@overture-os/ui';
import { useEffect } from 'react';
import { ShellLink } from '@/components/shell-link';
import { notificationsPath } from '@/lib/shell-route';
import { useShellServices } from '@/lib/shell/shell-services';
import type { TourStepName } from '@/lib/shell/tour-step';

/**
 * KD-4: mounted once in the shell, it keeps the notification centre current — the bell's number and the screen's rows
 * read and re-read by one store.
 */
export function NotificationCentreWatch() {
  const { notificationCentre } = useShellServices();
  useEffect(() => notificationCentre.follow(), [notificationCentre]);
  return null;
}

export function WebNotificationBell({
  current,
  variant,
}: {
  current: boolean;
  variant: 'header' | 'rail';
}) {
  const { notificationCentre } = useShellServices();
  return (
    <NotificationBell
      store={notificationCentre}
      variant={variant}
      current={current}
      render={
        <ShellLink
          href={notificationsPath()}
          data-tour={'notifications' satisfies TourStepName}
        />
      }
    />
  );
}

export function HeaderBell({ current }: { current: boolean }) {
  return <WebNotificationBell variant="header" current={current} />;
}
