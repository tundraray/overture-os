'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { useSpaceFilter } from '../../lib/shell/use-space-filter';
import { useAppOwnerActions } from './app-owner-actions';
import { spacePath } from '@overture-os/client';
import { useLogger } from '../../app-platform';
import { useReloadOnReconnect } from '../../lib/shell/use-reload-on-reconnect';
import { useShellServices } from '../../lib/shell/shell-services';
import type { Resource } from '../../use-resource';
import { LanguageSchema } from '@overture-os/contracts';
import { Button } from '../../button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '../../dropdown-menu';
import { Skeleton } from '../../skeleton';
import { PageContainer } from '../../page-container';
import { isNotFound } from '../../admin-errors';
import { focusShellTarget } from '../../focus';
import { RecordLabelRest } from '../library/record-label';
import { useAppendInNewChat } from '../library/use-in-chat';
import { useShellActions } from '../../lib/shell/shell-actions';
import { PageHeader } from '../../page-header';
import { ThreadNotice } from '../../thread-notice';
import { AppRead, type AppRecord } from './app-read';
import { AppView } from './app-view';
import { MenuTrigger } from '../library/record-card';
import { RollbackRecordDialog } from '../library/rollback-record-dialog';
import { AudienceTrigger, audienceButtonText } from '../library/share-dialog';

/**
 * An app's page: its header and the app's screen in the wide column, always in the current version (`AppRead`).
 * A deleted, closed or missing app — and a record that is not an app — gets one "not found" screen.
 */
export function AppPage({ id }: { id: string }) {
  return <AppRead id={id}>{(read) => <ReadApp read={read} />}</AppRead>;
}

function ReadApp({ read }: { read: Resource<AppRecord | null> }) {
  const { libraryIndex } = useShellServices();
  useReloadOnReconnect(read);
  useReloadOnReconnect({ reload: libraryIndex.refresh });
  const record = read.data;
  // A plugin's app has no page of its own: it opens in the panel of a conversation.
  if (
    isNotFound(read.error) ||
    record === null ||
    (record !== undefined && record.plugin !== null)
  )
    return <ThreadNotice variant="app-not-found" />;
  if (read.status === 'error')
    return <ThreadNotice variant="app-load-error" onRetry={read.reload} />;
  if (record === undefined) return <PageLoading />;
  // A call answered that the app is gone reads it again, and the read gives the "not found" screen.
  return (
    <AppPageView
      record={record}
      onShared={read.reload}
      onUnavailable={read.reload}
    />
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
  const tShell = useTranslations('shell');
  const recordId = record.id;
  const filter = useSpaceFilter();
  const logger = useLogger();
  const { newChatWith } = useShellActions();
  const toField = useAppendInNewChat();
  // The page has no conversation: a button opens a new one with its message and the app's tab selected.
  const toChat = useMemo(
    () => (text: string) =>
      newChatWith(text, { kind: 'app', appId: recordId, name: record.name }),
    [newChatWith, recordId, record.name],
  );

  useEffect(() => {
    focusShellTarget('page-title', logger);
  }, [recordId, logger]);

  return (
    <PageContainer variant="wide">
      <PageHeader
        title={record.name}
        parents={[{ title: tShell('sidebar.space'), href: spacePath(filter) }]}
        badge={<RecordLabelRest summary={record} showSource={!record.mine} />}
      >
        {record.mine && <OwnerActions record={record} onShared={onShared} />}
      </PageHeader>
      <section aria-label={record.name} tabIndex={-1} className="outline-none">
        {/* One screen per version: a new version starts with fresh filters and forms. */}
        <AppView
          key={record.version}
          record={record}
          plugin={null}
          onUnavailable={onUnavailable}
          toChat={toChat}
          toField={toField}
        />
      </section>
    </PageContainer>
  );
}

/**
 * The owner's header: "Who can see it: …" and "Refine in chat", then «⋯» with "Roll back to version {N}" and
 * "Delete". Below 768 px the first two move into «⋯». Versions have no gaps, so the previous one is the number below;
 * version 1 has none.
 */
function OwnerActions({
  record,
  onShared,
}: {
  record: AppRecord;
  onShared: () => void;
}) {
  const t = useTranslations('apps');
  const tLibrary = useTranslations('library');
  const locale = LanguageSchema.parse(useLocale());
  const actions = useAppOwnerActions({ record, onShared, leaveToList: true });
  const refine = tLibrary('editor.header.refine');
  const menuRef = useRef<HTMLButtonElement>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const previous = record.version > 1 ? record.version - 1 : null;
  // The dialog leaves with the last version to return to and does not come back with the next edit.
  if (previous === null && rollingBack) setRollingBack(false);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div className="hidden min-w-0 items-center gap-2 md:flex">
        <AudienceTrigger audience={record.audience} onClick={actions.share} />
        <Button variant="outline" size="sm" onClick={actions.refine}>
          {refine}
        </Button>
      </div>
      <DropdownMenu>
        <MenuTrigger ref={menuRef} name={record.name} />
        <DropdownMenuContent align="end" className="w-auto min-w-45">
          <DropdownMenuItem className="md:hidden" onClick={actions.share}>
            {audienceButtonText(tLibrary, record.audience, locale)}
          </DropdownMenuItem>
          <DropdownMenuItem className="md:hidden" onClick={actions.refine}>
            {refine}
          </DropdownMenuItem>
          {previous !== null && (
            <DropdownMenuItem onClick={() => setRollingBack(true)}>
              {tLibrary('pluginPage.rollback', { version: previous })}
            </DropdownMenuItem>
          )}
          {actions.remove !== null && (
            <DropdownMenuItem variant="destructive" onClick={actions.remove}>
              {tLibrary('row.delete')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {actions.dialogs}
      {previous !== null && (
        <RollbackRecordDialog
          record={record}
          toVersion={previous}
          body={t('rollbackBody', { version: previous })}
          open={rollingBack}
          onOpenChange={setRollingBack}
          returnFocus={menuRef}
        />
      )}
    </div>
  );
}

/** The page while the app is read: a header skeleton and three block skeletons of different heights. */
function PageLoading() {
  const t = useTranslations('apps');
  const tShell = useTranslations('shell');
  return (
    <PageContainer variant="wide">
      <PageHeader title={tShell('sidebar.space')} loading />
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
