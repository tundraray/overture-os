'use client';

import { useEffect, useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { PageContainer } from '@/components/page-container';
import { PageHeader } from '@/components/page-header';
import { ThreadNotice } from '@/components/thread-notice';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { MenuTrigger } from '@/features/library/library-row';
import { RecordLabelRest } from '@/features/library/record-label';
import { useAppendInNewChat } from '@/features/library/use-in-chat';
import {
  AudienceTrigger,
  audienceButtonText,
} from '@/features/library/share-dialog';
import { isNotFound } from '@/lib/admin-errors';
import { focusShellTarget } from '@/lib/focus';
import { appsPath } from '@/lib/shell-route';
import { useShellActions } from '@/lib/shell/shell-actions';
import { AppRead, type AppRecord } from './app-read';
import { AppView } from './app-view';
import { useAppOwnerActions } from './app-owner-actions';

/**
 * An app's page: its header and the app's screen in the wide column, always in the current version (`AppRead`).
 * A deleted, closed or missing app — and a record that is not an app — gets one "not found" screen.
 */
export function AppPage({ id }: { id: string }) {
  return (
    <AppRead id={id}>
      {(read) => {
        const record = read.data;
        if (isNotFound(read.error) || record === null)
          return <ThreadNotice variant="app-not-found" />;
        if (read.status === 'error')
          return (
            <ThreadNotice variant="app-load-error" onRetry={read.reload} />
          );
        if (record === undefined) return <PageLoading />;
        // A call answered that the app is gone reads it again, and the read gives the "not found" screen.
        return (
          <AppPageView
            record={record}
            onShared={read.reload}
            onUnavailable={read.reload}
          />
        );
      }}
    </AppRead>
  );
}

function AppPageView({
  record,
  onShared,
  onUnavailable,
}: {
  record: AppRecord;
  onShared: () => void;
  onUnavailable: () => void;
}) {
  const t = useTranslations('apps');
  const recordId = record.id;
  const { newChatWith } = useShellActions();
  const toField = useAppendInNewChat();
  // The page has no conversation: a button opens a new one with its message and the app's tab selected.
  const toChat = useMemo(
    () => (text: string) =>
      newChatWith(text, { kind: 'app', appId: recordId, name: record.name }),
    [newChatWith, recordId, record.name],
  );

  useEffect(() => {
    focusShellTarget('page-title');
  }, [recordId]);

  return (
    <PageContainer variant="wide">
      <PageHeader
        title={record.name}
        parents={[{ title: t('title'), href: appsPath() }]}
        badge={<RecordLabelRest summary={record} showSource={!record.mine} />}
      >
        {record.mine && <OwnerActions record={record} onShared={onShared} />}
      </PageHeader>
      <section aria-label={record.name} tabIndex={-1} className="outline-none">
        {/* One screen per version: a new version starts with fresh filters and forms. */}
        <AppView
          key={record.version}
          record={record}
          onUnavailable={onUnavailable}
          toChat={toChat}
          toField={toField}
        />
      </section>
    </PageContainer>
  );
}

/**
 * The owner's header: "Who can see it: …" and "Refine in chat", then «⋯» with "Delete". Below 768 px the first two
 * move into «⋯».
 */
function OwnerActions({
  record,
  onShared,
}: {
  record: AppRecord;
  onShared: () => void;
}) {
  const tLibrary = useTranslations('library');
  const locale = useLocale();
  const actions = useAppOwnerActions({ record, onShared, leaveToList: true });
  const refine = tLibrary('editor.header.refine');
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div className="hidden min-w-0 items-center gap-2 md:flex">
        <AudienceTrigger audience={record.audience} onClick={actions.share} />
        <Button variant="outline" size="sm" onClick={actions.refine}>
          {refine}
        </Button>
      </div>
      <DropdownMenu>
        <MenuTrigger name={record.name} />
        <DropdownMenuContent align="end" className="w-auto min-w-45">
          <DropdownMenuItem className="md:hidden" onClick={actions.share}>
            {audienceButtonText(tLibrary, record.audience, locale)}
          </DropdownMenuItem>
          <DropdownMenuItem className="md:hidden" onClick={actions.refine}>
            {refine}
          </DropdownMenuItem>
          {actions.remove !== null && (
            <DropdownMenuItem variant="destructive" onClick={actions.remove}>
              {tLibrary('row.delete')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {actions.dialogs}
    </div>
  );
}

/** The page while the app is read: a header skeleton and three block skeletons of different heights. */
function PageLoading() {
  const t = useTranslations('apps');
  return (
    <PageContainer variant="wide">
      <PageHeader
        title={t('title')}
        titleField={<Skeleton className="h-4 w-40" />}
      />
      <div aria-busy className="flex flex-col gap-4">
        <p role="status" className="sr-only">
          {t('pageLoading')}
        </p>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    </PageContainer>
  );
}
