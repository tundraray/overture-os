'use client';

import { threadPath } from '@overture-os/client';
import { NotificationCentreView } from '../../notification-centre';
import { PageContainer } from '../../page-container';
import { ShellLink } from '../../shell-link';
import { useShellServices } from '../../lib/shell/shell-services';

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
