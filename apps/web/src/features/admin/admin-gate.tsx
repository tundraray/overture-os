'use client';

import { useTranslations } from 'next-intl';

import type { ShellRoute } from '@overture-os/client';
import {
  DataTable,
  PageContainer,
  pageTitle,
  ThreadNotice,
  useAdminRight,
  useAdminTitles,
  useDocumentTitle,
} from '@overture-os/ui';

import { AdminScreen } from './admin-screen';

type AdminGateProps = { route: Extract<ShellRoute, { kind: 'admin' }> };

/**
 * The only place the web decides whether to show the panel (design-admin.md, State Transitions). A section
 * screen, and so every `/api/admin/…` request, mounts only for an administrator (Invariant 1); until the right
 * is known the main area holds the table's Loading state named after the section (AD-01).
 */
export function AdminGate({ route }: AdminGateProps) {
  const right = useAdminRight();
  const t = useTranslations('shell.notice.noAccess');
  const titles = useAdminTitles();
  // An administrator's screen titles the tab itself (`PageHeader`); until the right is known the tab
  // names the panel only, so a refused user never sees a section's title.
  // UXRD MC-19: the tab title of AD-02 names neither a section of the panel nor a record.
  useDocumentTitle(
    right === 'denied'
      ? pageTitle(t('title'))
      : right === 'unknown'
        ? pageTitle(titles.panel)
        : undefined,
  );

  if (right === 'denied') return <ThreadNotice variant="no-access" />;
  return (
    // D-20: the whole panel stands in the wide column; a wide table scrolls inside it.
    <PageContainer variant="wide">
      {right === 'admin' ? (
        <AdminScreen section={route.section} page={route.page} />
      ) : (
        <DataTable
          caption={titles.section(route.section)}
          columns={[]}
          state={{ status: 'loading' }}
        />
      )}
    </PageContainer>
  );
}
