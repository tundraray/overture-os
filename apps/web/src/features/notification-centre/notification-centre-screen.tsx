'use client';

import { NotificationCentreView } from '@overture-os/ui';
import { PageContainer } from '@/components/page-container';
import { ShellLink } from '@/components/shell-link';
import { threadPath } from '@/lib/shell-route';
import { useShellServices } from '@/lib/shell/shell-services';

export function NotificationCentreScreen() {
  const { notificationCentre } = useShellServices();
  return (
    <PageContainer variant="wide">
      <NotificationCentreView
        store={notificationCentre}
        renderThreadLink={(thread, props) => (
          <ShellLink href={threadPath(thread.id)} {...props} />
        )}
      />
    </PageContainer>
  );
}
