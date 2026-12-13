'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronDownIcon, PlusIcon, RotateCwIcon } from 'lucide-react';
import { useStore } from 'zustand';
import type { RecordSummary } from '@overture-os/contracts';
import { PageHeader } from '@/components/page-header';
import { useShellServices } from '@/lib/shell/shell-services';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { focusShellTarget } from '@/lib/focus';
import { builtinName } from '@/i18n/builtin-name';
import type { Locale } from '@/i18n/pick-locale';
import { newRecordPath, recordPath } from '@/lib/shell-route';
import { cn } from '@/lib/utils';
import { LibraryRow } from './library-row';
import { sharedWithViewer, shownInLibrary } from './record-rules';
import { NewPluginDialog, useMayLeadPlugins } from './plugins/plugin-dialogs';
import { useInChat } from './use-in-chat';
import { PageContainer } from '@/components/page-container';

/** Rows of a group skeleton (UXRD LB-02, Loading). */
const SKELETON_ROWS = [0, 1] as const;

/** A group of one turned-on plugin: its row and its records of the active release. */
type PluginGroup = { plugin: RecordSummary; records: RecordSummary[] };

type Groups = {
  mine: RecordSummary[];
  shared: RecordSummary[];
  plugins: RecordSummary[];
  pluginGroups: PluginGroup[];
  system: RecordSummary[];
};

/**
 * plugins KD-4, deep-agents DA-15: "Mine" — the viewer's own records; "Open to you" — colleagues' records opened to
 * the viewer; "Plugins" — the plugins they see; a group per turned-on plugin with
 * its records; "System" — the records without an author. By the shown name.
 */
function groupsOf(
  records: ReadonlyMap<string, RecordSummary>,
  locale: Locale,
): Groups {
  const rows = [...records.values()]
    .filter(shownInLibrary)
    .sort((a, b) =>
      builtinName(a, locale).localeCompare(builtinName(b, locale), locale),
    );
  const plugins = rows.filter((record) => record.kind === 'plugin');
  return {
    mine: rows.filter(
      (record) =>
        record.mine && record.plugin === null && record.kind !== 'plugin',
    ),
    shared: rows.filter((record) => sharedWithViewer(record) !== null),
    plugins,
    pluginGroups: plugins
      .filter((plugin) => plugin.enabled === true)
      .map((plugin) => ({
        plugin,
        records: rows.filter((record) => record.plugin?.id === plugin.id),
      })),
    system: rows.filter(
      (record) =>
        record.author === null &&
        record.plugin === null &&
        record.kind !== 'plugin',
    ),
  };
}

/**
 * Screen 4 "Library" (plugins UXRD LB-10 – LB-13): the groups one under another in the feed column. The list is
 * the shell's `libraryIndex`, re-read on every entry. A failed re-read keeps the rows already on screen.
 */
export function LibraryScreen() {
  const { libraryIndex } = useShellServices();
  const { status, records } = useStore(libraryIndex);
  const inChat = useInChat();
  const t = useTranslations('library');
  const locale = useLocale();
  const mayLead = useMayLeadPlugins();
  const [creating, setCreating] = useState(false);
  const createInChat = () => inChat({ text: t('screen.template') });
  const newPlugin = mayLead ? () => setCreating(true) : null;

  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex]);

  // UXRD, focus order: after the move to the page, focus lands on its title.
  useEffect(() => {
    focusShellTarget('page-title');
  }, []);

  return (
    <PageContainer variant="wide">
      <PageHeader title={t('screen.title')}>
        <CreateActions onCreateInChat={createInChat} onNewPlugin={newPlugin} />
      </PageHeader>
      {mayLead && (
        <NewPluginDialog open={creating} onOpenChange={setCreating} />
      )}
      {records === null && status === 'error' ? (
        <ListLoadError
          text={t('screen.failed')}
          retry={t('retry')}
          onRetry={() => void libraryIndex.refresh()}
        />
      ) : records === null ? (
        <LoadingGroups
          label={t('screen.loading')}
          titles={[t('screen.mine'), t('screen.plugins'), t('screen.system')]}
        />
      ) : (
        <LibraryGroups
          groups={groupsOf(records, locale)}
          onCreateInChat={createInChat}
          onNewPlugin={newPlugin}
        />
      )}
    </PageContainer>
  );
}

function LibraryGroups({
  groups,
  onCreateInChat,
  onNewPlugin,
}: {
  groups: Groups;
  onCreateInChat: () => void;
  onNewPlugin: (() => void) | null;
}) {
  const t = useTranslations('library');
  return (
    <>
      <Group
        title={t('screen.mine')}
        records={groups.mine}
        showSource={false}
        empty={
          <div className="flex flex-col items-start gap-2 px-4 py-3 text-ui">
            <p className="text-foreground font-medium">{t('screen.noOwn')}</p>
            <p className="text-muted-foreground">{t('screen.noOwnHint')}</p>
            <Button variant="outline" size="sm" onClick={onCreateInChat}>
              {t('screen.createInChat')}
            </Button>
          </div>
        }
      />
      {groups.shared.length > 0 && (
        <Group
          title={t('screen.shared')}
          records={groups.shared}
          showSource
          empty={null}
        />
      )}
      <Group
        title={t('screen.plugins')}
        records={groups.plugins}
        showSource
        empty={<EmptyLine>{t('screen.noPlugins')}</EmptyLine>}
        action={
          onNewPlugin !== null && (
            // Below 768 px the menu «+» of the header holds it (UXRD, Responsive).
            <Button
              variant="ghost"
              size="sm"
              onClick={onNewPlugin}
              className="hidden md:inline-flex"
            >
              {t('screen.newPlugin')}
            </Button>
          )
        }
      />
      {groups.pluginGroups.map((group) => (
        <PluginGroupSection key={group.plugin.id} group={group} />
      ))}
      {groups.system.length > 0 && (
        <Group
          title={t('screen.system')}
          records={groups.system}
          showSource
          empty={null}
        />
      )}
    </>
  );
}

type GroupProps = {
  title: string;
  records: RecordSummary[];
  showSource: boolean;
  empty: ReactNode;
  /** "New plugin" at the right of the heading. */
  action?: ReactNode;
};

function Group({ title, records, showSource, empty, action }: GroupProps) {
  return (
    <RecordGroup title={title} count={records.length} action={action}>
      {records.length === 0 ? (
        empty
      ) : (
        <Rows records={records} showSource={showSource} />
      )}
    </RecordGroup>
  );
}

/** A group of a record list: the heading "{title} · {count}" with an action at its right, then its rows or its empty line. */
export function RecordGroup({
  title,
  count,
  action,
  children,
}: {
  title: string;
  count: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations('library');
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <div className="flex min-h-7 items-center justify-between gap-2 px-4">
        <h2
          id={headingId}
          className="text-muted-foreground text-caption font-medium"
        >
          {t('screen.groupCount', { title, count })}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The card the rows of a group stand in. */
export function RowsCard({ children }: { children: ReactNode }) {
  return (
    <ul className="bg-card border-border flex flex-col overflow-hidden rounded-lg border px-4 py-1">
      {children}
    </ul>
  );
}

function Rows({
  records,
  showSource,
}: {
  records: RecordSummary[];
  showSource: boolean;
}) {
  return (
    <RowsCard>
      {records.map((record) => (
        <LibraryRow key={record.id} record={record} showSource={showSource} />
      ))}
    </RowsCard>
  );
}

/** A list that could not be read: the reason and "Retry" in the middle of the area. */
export function ListLoadError({
  text,
  retry,
  onRetry,
}: {
  text: string;
  retry: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-ui">
      <p role="alert">{text}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RotateCwIcon aria-hidden />
        {retry}
      </Button>
    </div>
  );
}

/**
 * LB-12: the group of a turned-on plugin. The heading is an `h2` with the plugin's name as a link to its page, the
 * count, and a separate button that folds the group (`aria-expanded`); the fold lives in the screen's state.
 */
function PluginGroupSection({ group }: { group: PluginGroup }) {
  const t = useTranslations('library');
  const locale = useLocale();
  const headingId = useId();
  const listId = useId();
  const [open, setOpen] = useState(true);
  const name = builtinName(group.plugin, locale);
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <div className="flex min-h-7 items-center gap-1 px-4">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={t('screen.toggleGroup', { name })}
          onClick={() => setOpen((current) => !current)}
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              'transition-transform duration-150',
              !open && '-rotate-90',
            )}
          />
        </Button>
        <h2
          id={headingId}
          className="text-muted-foreground text-caption font-medium"
        >
          <Link
            href={recordPath(group.plugin.id)}
            className="rounded-sm underline-offset-2 hover:underline"
          >
            {name}
          </Link>
          {` · ${group.records.length}`}
        </h2>
      </div>
      <div id={listId} hidden={!open}>
        {group.records.length === 0 ? (
          <EmptyLine>{t('screen.emptyPlugin')}</EmptyLine>
        ) : (
          <Rows records={group.records} showSource={false} />
        )}
      </div>
    </section>
  );
}

function EmptyLine({ children }: { children: string }) {
  return (
    <p className="text-muted-foreground px-4 py-3 text-body">{children}</p>
  );
}

/** A record list while it loads: the group headings and two skeleton rows in each; a screen reader hears `label`. */
export function LoadingGroups({
  label,
  titles,
}: {
  label: string;
  titles: readonly string[];
}) {
  return (
    <>
      <p role="status" className="sr-only">
        {label}
      </p>
      {titles.map((title) => (
        <section key={title} aria-hidden className="flex flex-col gap-1">
          <h2 className="text-muted-foreground px-4 text-caption font-medium">
            {title}
          </h2>
          {SKELETON_ROWS.map((row) => (
            <div key={row} className="flex flex-col gap-2 px-4 py-3">
              <Skeleton className="h-4 w-2/5" />
              <Skeleton className="h-3 w-4/5" />
            </div>
          ))}
        </section>
      ))}
    </>
  );
}

/**
 * "Create in chat", "Fill in a form" and "New skill" from 768 px; below it all three in the menu «+» (MC-1,
 * agent-guidance MC-10), with "New plugin" for whom the session lets lead plugins (plugins UXRD, Responsive). A deep
 * agent has no form: it is created in the chat (deep-agents UXRD DA-01).
 */
function CreateActions({
  onCreateInChat,
  onNewPlugin,
}: {
  onCreateInChat: () => void;
  onNewPlugin: (() => void) | null;
}) {
  const router = useRouter();
  const t = useTranslations('library');
  const openForm = () => router.push(newRecordPath('agent'));
  const newSkill = () => router.push(newRecordPath('skill'));
  return (
    <>
      <div className="hidden items-center gap-2 md:flex">
        <Button variant="outline" size="sm" onClick={onCreateInChat}>
          {t('screen.createInChat')}
        </Button>
        <Button variant="outline" size="sm" onClick={openForm}>
          {t('screen.fillForm')}
        </Button>
        <Button variant="outline" size="sm" onClick={newSkill}>
          {t('screen.newSkill')}
        </Button>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              size="icon"
              aria-label={t('screen.create')}
              className="md:hidden"
            />
          }
        >
          <PlusIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-40">
          <DropdownMenuItem onClick={onCreateInChat}>
            {t('screen.createInChat')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={openForm}>
            {t('screen.agentForm')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={newSkill}>
            {t('screen.newSkill')}
          </DropdownMenuItem>
          {onNewPlugin !== null && (
            <DropdownMenuItem onClick={onNewPlugin}>
              {t('screen.newPlugin')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
