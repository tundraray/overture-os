'use client';

import type { ReactNode } from 'react';
import { Package } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { RecordSummary } from '@overture-os/contracts';
import { RecordPlaceholder, useAdminTitles } from '@/components/admin-header';
import {
  DataTable,
  resourceTableState,
  type DataTableColumn,
  type DataTableRow,
} from '@/components/data-table';
import { MemoryPage } from '@/features/library/memory/memory-page';
import { audienceText } from '@/features/library/plugins/share-dialog';
import { PageHeader } from '@/components/page-header';
import { ShellLink } from '@/components/shell-link';
import { ThreadNotice } from '@/components/thread-notice';
import { StateBadge } from '@/components/state-badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useResource, type Resource } from '@/hooks/use-resource';
import { systemLibraryApi } from '@/features/library/library-api';
import { isNotFound } from '@/lib/admin-errors';
import { builtinName } from '@/i18n/builtin-name';
import type { LibraryTranslator } from '@/i18n/catalog';
import type { Locale } from '@/i18n/pick-locale';
import {
  adminLibraryTabPath,
  adminRecordPath,
  LIBRARY_TABS,
  recordPath,
  type AdminPage,
  type LibraryTab,
} from '@/lib/shell-route';
import { SelfLearningSettingsForm } from './self-learning-settings-form';
import { LibrarySettingsForm } from './library-settings-form';
import { RunningAgentsSettingsForm } from './running-agents-settings-form';
import { useCreatedHandoff } from '@/features/library/record-editor';
import { SystemRecordPage } from './system-record-page';

type SectionTranslator = ReturnType<typeof useTranslations<'admin.library'>>;

const systemColumns = (t: SectionTranslator): readonly DataTableColumn[] => [
  { header: t('record') },
  { header: t('kind') },
  { header: t('version'), align: 'end' },
];

const pluginColumns = (t: SectionTranslator): readonly DataTableColumn[] => [
  { header: t('plugin') },
  { header: t('lead') },
  { header: t('version'), align: 'end' },
  { header: t('audience') },
];

type LibrarySectionProps = {
  /** A tab, a record or a new record, from the address (design-web.md KD-1). */
  page: AdminPage;
};

/**
 * plugins UXRD AD-01: the panel's "Library", tabs "Built-in" and "Plugins" over one read (KD-9). Each tab is an
 * address, so a reload and "Back" return it (DC-6); a built-in record is AL-03, a plugin opens its page in the
 * library. Mounted by `AdminScreen` only, under `AdminGate`.
 */
export function LibrarySection({ page }: LibrarySectionProps) {
  if (page.kind === 'record')
    return <LibraryRecord key={page.key} id={page.key} />;
  if (page.kind === 'memory')
    return <MemoryPage key={page.key} id={page.key} variant="panel" />;
  return (
    <LibraryTabs
      tab={page.kind === 'list' ? (page.tab ?? 'system') : 'system'}
    />
  );
}

/** `/admin/library/<id>`: the record read on open; any 404 is the panel's "Record not found". */
function LibraryRecord({ id }: { id: string }) {
  const t = useTranslations('admin.library');
  const record = useResource(() => systemLibraryApi.get(id), `library:${id}`);
  // Taken on mount, before the record is read: leaving during the read must not leave the handoff behind.
  const created = useCreatedHandoff(adminRecordPath('library', id));
  if (isNotFound(record.error))
    return <ThreadNotice variant="record-not-found" section="library" />;
  if (record.data === undefined) {
    return (
      <RecordPlaceholder
        section="library"
        resource={record}
        loadFailed={t('loadFailed')}
      />
    );
  }
  // The plugin page is the web part's (plugins design-plugins.md); no plugin is read here before it.
  if (record.data.kind === 'plugin')
    return <ThreadNotice variant="record-not-found" section="library" />;
  // The panel reads only built-in records: AL-02, the administrator edits them.
  return <SystemRecordPage record={record.data} created={created} />;
}

function LibraryTabs({ tab }: { tab: LibraryTab }) {
  const t = useTranslations('admin.library');
  const titles = useAdminTitles();
  const title = titles.section('library');
  const list = useResource(systemLibraryApi.system, 'library:system');

  return (
    <>
      <PageHeader area={titles.panel} title={title} />
      <Tabs value={tab} className="gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <TabsList>
            {LIBRARY_TABS.map((value) => (
              <TabsTrigger
                key={value}
                value={value}
                nativeButton={false}
                render={<ShellLink href={adminLibraryTabPath(value)} />}
              >
                {t(`tabs.${value}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value={tab}>
          {tab === 'system' && (
            <div className="flex flex-col gap-8">
              <SystemTab caption={t('tabs.system')} list={list} />
              <LibrarySettingsForm />
              <RunningAgentsSettingsForm />
              <SelfLearningSettingsForm />
            </div>
          )}
          {tab === 'plugins' && (
            <PluginsTab caption={t('tabs.plugins')} list={list} />
          )}
        </TabsContent>
      </Tabs>
    </>
  );
}

/** The record's name; `extra` follows it on the same line. */
function NameCell({ name, extra }: { name: string; extra?: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="truncate" title={name}>
        {name}
      </span>
      {extra}
    </span>
  );
}

type SystemRowContext = {
  t: SectionTranslator;
  tLibrary: LibraryTranslator;
  locale: Locale;
};

function systemRow(
  record: RecordSummary,
  { t, tLibrary, locale }: SystemRowContext,
): DataTableRow {
  const name = builtinName(record, locale);
  return {
    key: record.id,
    name,
    href: adminRecordPath('library', record.id),
    cells: [
      <NameCell
        key="name"
        name={name}
        extra={
          record.builtinKey !== null && (
            <StateBadge variant="source">{t('builtin')}</StateBadge>
          )
        }
      />,
      tLibrary('kind', { kind: record.kind }),
      record.version,
    ],
  };
}

type TabProps = { caption: string; list: Resource<RecordSummary[]> };

/** "Built-in": the built-in records of the company; never empty, the built-in ones are always there. */
function SystemTab({ caption, list }: TabProps) {
  const t = useTranslations('admin.library');
  const tLibrary = useTranslations('library');
  const locale = useLocale();
  const state = resourceTableState(list, t('loadFailed'), (records) => ({
    rows: records
      .filter((record) => record.kind !== 'plugin')
      .map((record) => systemRow(record, { t, tLibrary, locale })),
  }));
  return (
    <DataTable caption={caption} columns={systemColumns(t)} state={state} />
  );
}

/** "Plugins": every plugin of the company; a row opens the plugin's page in the library (MC-28). */
function PluginsTab({ caption, list }: TabProps) {
  const t = useTranslations('admin.library');
  const tLibrary = useTranslations('library');
  const locale = useLocale();
  const state = resourceTableState(list, t('loadFailed'), (records) => ({
    rows: records
      .filter((record) => record.kind === 'plugin')
      .map((record): DataTableRow => {
        const name = builtinName(record, locale);
        return {
          key: record.id,
          name,
          href: recordPath(record.id),
          cells: [
            <NameCell key="name" name={name} />,
            record.author?.name ?? '',
            record.version,
            audienceText(tLibrary, record.audience, locale) ?? '',
          ],
        };
      }),
    empty: {
      Icon: Package,
      title: t('pluginsEmpty'),
      description: t('pluginsEmptyHint'),
    },
  }));
  return (
    <DataTable caption={caption} columns={pluginColumns(t)} state={state} />
  );
}
