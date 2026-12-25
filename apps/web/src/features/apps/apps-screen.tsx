'use client';

import { useEffect } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { PlusIcon } from 'lucide-react';
import { useStore } from 'zustand';
import type { RecordSummary } from '@overture-os/contracts';
import { PageContainer } from '@/components/page-container';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import {
  ListLoadError,
  LoadingGroups,
  RecordGroup,
} from '@/features/library/library-screen';
import { CardGrid } from '@/features/library/record-card';
import { sharedWithViewer } from '@/features/library/record-rules';
import { useInChat } from '@/features/library/use-in-chat';
import { focusShellTarget } from '@/lib/focus';
import { useShellServices } from '@/lib/shell/shell-services';
import { AppRecordCard } from './app-record-card';

type AppGroups = { mine: RecordSummary[]; shared: RecordSummary[] };

/** The viewer's own apps and the apps opened to the viewer or their role, each by name. */
function appGroupsOf(
  records: ReadonlyMap<string, RecordSummary>,
  locale: string,
): AppGroups {
  const apps = [...records.values()]
    .filter((record) => record.kind === 'app')
    .sort((a, b) => a.name.localeCompare(b.name, locale));
  return {
    mine: apps.filter((record) => record.mine),
    shared: apps.filter((record) => sharedWithViewer(record) !== null),
  };
}

/**
 * "My apps": the apps of the shell's `libraryIndex`, re-read on every entry, in the groups "Created by you" and
 * "Shared with you". A failed re-read keeps the cards already on screen.
 */
export function AppsScreen() {
  const { libraryIndex } = useShellServices();
  const { status, records } = useStore(libraryIndex);
  const inChat = useInChat();
  const t = useTranslations('apps');
  const locale = useLocale();
  const askInChat = () => inChat({ text: t('askTemplate') });

  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex]);

  useEffect(() => {
    focusShellTarget('page-title');
  }, []);

  return (
    <PageContainer variant="wide">
      <PageHeader title={t('title')}>
        <Button
          variant="outline"
          size="sm"
          onClick={askInChat}
          className="hidden md:inline-flex"
        >
          {t('askInChat')}
        </Button>
        {/* Below 768 px the header keeps only the icon. */}
        <Button
          variant="outline"
          size="icon"
          aria-label={t('askInChat')}
          onClick={askInChat}
          className="md:hidden"
        >
          <PlusIcon aria-hidden />
        </Button>
      </PageHeader>
      {records === null && status === 'error' ? (
        <ListLoadError
          text={t('failed')}
          retry={t('retry')}
          onRetry={() => void libraryIndex.refresh()}
        />
      ) : records === null ? (
        <LoadingGroups label={t('loading')} titles={[t('mine'), t('shared')]} />
      ) : (
        <Groups groups={appGroupsOf(records, locale)} onAskInChat={askInChat} />
      )}
    </PageContainer>
  );
}

function Groups({
  groups,
  onAskInChat,
}: {
  groups: AppGroups;
  onAskInChat: () => void;
}) {
  const t = useTranslations('apps');
  return (
    <>
      <RecordGroup title={t('mine')} count={groups.mine.length}>
        {groups.mine.length === 0 ? (
          <div className="flex flex-col items-start gap-2 py-3 text-ui">
            <p className="text-muted-foreground">{t('noOwn')}</p>
            <Button variant="outline" size="sm" onClick={onAskInChat}>
              {t('askInChat')}
            </Button>
          </div>
        ) : (
          <CardGrid>
            {groups.mine.map((record) => (
              <AppRecordCard
                key={record.id}
                record={record}
                showSource={false}
              />
            ))}
          </CardGrid>
        )}
      </RecordGroup>
      {groups.shared.length > 0 && (
        <RecordGroup title={t('shared')} count={groups.shared.length}>
          <CardGrid>
            {groups.shared.map((record) => (
              <AppRecordCard key={record.id} record={record} showSource />
            ))}
          </CardGrid>
        </RecordGroup>
      )}
    </>
  );
}
