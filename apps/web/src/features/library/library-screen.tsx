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
import { cn } from 'cn';
import { LibraryRow } from './library-row';
import { sharedWithViewer } from './record-rules';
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
  builtin: RecordSummary[];
};

/**
 * plugins KD-4, deep-agents DA-15: "Mine" — the viewer's own records; "Open to you" — colleagues' records opened to
 * the viewer; "Plugins" — the plugins they see; a group per turned-on plugin with
 * its records; "Built-in" — the records without an author. By the shown name.
 */
function groupsOf(
  records: ReadonlyMap<string, RecordSummary>,
  locale: Locale,
): Groups {
  const rows = [...records.values()].sort((a, b) =>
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
    builtin: rows.filter(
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
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-sm leading-5">
          <p role="alert">{t('screen.failed')}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void libraryIndex.refresh()}
          >
            <RotateCwIcon aria-hidden />
            {t('retry')}
          </Button>
        </div>
      ) : records === null ? (
        <LoadingGroups />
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
          <div className="flex flex-col items-start gap-2 px-4 py-3 text-sm leading-5">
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
      {groups.builtin.length > 0 && (
        <Group
          title={t('screen.builtin')}
          records={groups.builtin}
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
  const t = useTranslations('library');
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <div className="flex min-h-7 items-center justify-between gap-2 px-4">
        <h2
          id={headingId}
          className="text-muted-foreground text-xs leading-4 font-medium"
        >
          {t('screen.groupCount', { title, count: records.length })}
        </h2>
        {action}
      </div>
      {records.length === 0 ? (
        empty
      ) : (
        <Rows records={records} showSource={showSource} />
      )}
    </section>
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
    <ul className="bg-card border-border flex flex-col overflow-hidden rounded-lg border px-4 py-1">
      {records.map((record) => (
        <LibraryRow key={record.id} record={record} showSource={showSource} />
      ))}
    </ul>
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
          className="text-muted-foreground text-xs leading-4 font-medium"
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
    <p className="text-muted-foreground px-4 py-3 text-sm leading-5">
      {children}
    </p>
  );
}

/** LB-02 Loading: the group headings and two skeleton rows in each; a screen reader hears MC-3. */
function LoadingGroups() {
  const t = useTranslations('library');
  return (
    <>
      <p role="status" className="sr-only">
        {t('screen.loading')}
      </p>
      {[t('screen.mine'), t('screen.plugins'), t('screen.builtin')].map(
        (title) => (
          <section key={title} aria-hidden className="flex flex-col gap-1">
            <h2 className="text-muted-foreground px-4 text-xs leading-4 font-medium">
              {title}
            </h2>
            {SKELETON_ROWS.map((row) => (
              <div key={row} className="flex flex-col gap-2 px-4 py-3">
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-3 w-4/5" />
              </div>
            ))}
          </section>
        ),
      )}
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
