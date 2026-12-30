'use client';

import { threadPath } from '@overture-os/contracts';
import { isRowShown } from '@overture-os/client';
import { NotificationCentreView } from '../../notification-centre';
import { PageContainer } from '../../page-container';
import { ShellLink } from '../../shell-link';
import { useAccess, useShellServices } from '../../lib/shell/shell-services';

export function NotificationCentreScreen() {
  const { notificationCentre } = useShellServices();
  const access = useAccess();
  return (
    <PageContainer variant="wide">
      <NotificationCentreView
        store={notificationCentre}
        isShown={({ id, projectId }) =>
          isRowShown(access, { threadId: id, projectId })
        }
        renderThreadLink={(thread, props) => (
          <ShellLink href={threadPath(thread.id)} {...props} />
        )}
      />
    </PageContainer>
  );
}
