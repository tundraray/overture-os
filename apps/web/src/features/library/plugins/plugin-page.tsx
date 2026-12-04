'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import Link from 'next/link';
import { Combobox } from '@base-ui/react/combobox';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { LoaderCircle, MoreHorizontalIcon, X } from 'lucide-react';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import {
  RECORD_DESCRIPTION_MAX_LENGTH,
  RECORD_NAME_MAX_LENGTH,
  type CopyResult,
  type PluginComposition,
  type RecordDetail,
  type RecordSummary,
} from '@overture-os/contracts';
import { CAPTION, FormError, FormWarning } from '@/components/admin-form';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { SavingSwitch } from '@/components/saving-switch';
import { PageHeader } from '@/components/page-header';
import { ShellLink } from '@/components/shell-link';
import { useShellServices } from '@/features/shell/shell-actions';
import { SCREEN_EDIT } from '@/features/shell/leave-guard';
import { StateBadge } from '@/components/state-badge';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { useResource } from '@/hooks/use-resource';
import { describeApiError } from '@/lib/api/api-request';
import { focusShellTarget } from '@/lib/focus';
import { builtinName } from '@/i18n/builtin-name';
import { formatDay } from '@/i18n/formats';
import { failedText } from '@/i18n/server-text';
import { libraryApi } from '@/features/library/library-api';
import { describeLibraryError } from '@/features/library/library-errors';
import { recordAction } from '@/features/library/record-action';
import { recipientNote } from '@/features/library/record-rules';
import { logger } from '@/lib/logger';
import { schedulesApi } from '@/features/schedules/schedules-api';
import { libraryPath, recordPath } from '@/lib/shell-route';
import { cn } from 'cn';
import { validateRecordText } from '../agent-fields';
import { DeleteRecordDialog } from '../delete-record-dialog';
import { RecipientNoteView } from '../definition-view';
import { AddToPluginDialog, TextInput, droppedNames } from './plugin-dialogs';
import { RECORD_KIND_ICON, RecordLabel } from '../record-label';
import { ShareDialog, audienceText } from './share-dialog';

/** What the switch reads of a plugin: its library row, or the plugin's page. */
type SwitchedPlugin = Pick<
  RecordSummary,
  'id' | 'name' | 'builtinKey' | 'plugin' | 'enabled' | 'composition'
>;

/** The names of the viewer's schedules that send tasks to the plugin's agents (OF-01). */
async function schedulesOfPlugin(plugin: SwitchedPlugin): Promise<string[]> {
  const records = new Set(
    plugin.composition?.records.map((record) => record.id) ?? [],
  );
  const { schedules } = await schedulesApi.list();
  return schedules
    .filter(
      (schedule) =>
        schedule.state !== 'completed' &&
        schedule.agent !== null &&
        records.has(schedule.agent.id),
    )
    .map((schedule) => schedule.name);
}

/**
 * The plugin's switch (design-web.md KD-5; library-row.md; plugin-record.md, part 1): `SavingSwitch` turns the
 * plugin on at once. Off always goes through the plugin's off function: the viewer's schedules on the plugin's agents
 * are read first, and with any of them OF-01 names them before the plugin goes off (AC-27.1). Every change re-reads
 * `libraryIndex`, so the plugin's group and the menu «+» follow without a reload (AC-24.2). A refused read or switch
 * is a Caption under the switch, and the plugin stays on.
 */
export function PluginSwitch({ plugin }: { plugin: SwitchedPlugin }) {
  const { libraryIndex } = useShellServices();
  const t = useTranslations('library');
  const tErrors = useTranslations('errors');
  const locale = useLocale();
  const name = builtinName(plugin, locale);
  const [schedules, setSchedules] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ReactNode>(null);

  async function setEnabled(enabled: boolean): Promise<void> {
    await recordAction(
      { recordId: plugin.id, kind: 'plugin', action: 'enable', version: null },
      () => libraryApi.setEnabled(plugin.id, enabled),
    );
    toast.success(t(enabled ? 'plugin.enabled' : 'plugin.disabled', { name }));
    await libraryIndex.refresh();
  }

  async function turnOff(): Promise<void> {
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      let names: string[];
      try {
        names = await schedulesOfPlugin(plugin);
      } catch (cause) {
        logger.warn('library: plugin schedules read failed', {
          recordId: plugin.id,
          ...describeApiError(cause),
        });
        setError(failedText(tErrors, 'save', cause));
        return;
      }
      if (names.length > 0) {
        setSchedules(names);
        return;
      }
      try {
        await setEnabled(false);
      } catch (cause) {
        // `recordAction` has logged the refusal.
        setError(failedText(tErrors, 'save', cause));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    // library-row.md: "On" / "Off" is a Caption, like the row's and the header's other captions.
    <div className={cn(CAPTION, 'flex flex-col gap-1')}>
      <SavingSwitch
        label={t('plugin.on')}
        labelOff={t('plugin.off')}
        accessibleName={t('plugin.switch', { name })}
        checked={plugin.enabled === true}
        onSave={setEnabled}
        logEvent="library: plugin enable"
        confirmOff={() => void turnOff()}
        disabled={pending}
      />
      {error !== null && (
        <p role="alert" className={cn(CAPTION, 'text-destructive')}>
          {error}
        </p>
      )}
      <ConfirmDialog
        open={schedules !== null}
        onOpenChange={(open) => {
          if (!open) setSchedules(null);
        }}
        title={t('plugin.offTitle', { name })}
        body={t('plugin.offBody', { names: (schedules ?? []).join(', ') })}
        confirmLabel={t('plugin.offConfirm')}
        onConfirm={() => setEnabled(false)}
        // `recordAction` has logged the refusal.
        refusalText={(cause) => failedText(tErrors, 'save', cause)}
      />
    </div>
  );
}

/** The plugin as `GET /api/library/:id` answers it. */
export type PluginRecord = Extract<RecordDetail, { kind: 'plugin' }>;

/** Versions the list shows before "Show all" (plugins UXRD PL-06). */
const VERSIONS_SHOWN = 5;

/** The kinds of the composition in the order of PL-04; a kind without records is not shown. */
const COMPOSITION_KINDS = ['agent', 'deep_agent', 'skill'] as const;

type CompositionRow = PluginComposition['records'][number];

/**
 * The plugin's page `/library/<id>` (plugins UXRD Screen 5; plugin-record.md; design-web.md KD-1 – KD-3): to whom
 * the server gives `canEdit` — the lead and an administrator — the base, the release block, the composition, the
 * systems and the versions; to a recipient the reading of what the plugin holds with its switch. The flags decide
 * every control: the server checks each action (KD-10).
 */
export function PluginPage({
  plugin,
  reload,
}: {
  plugin: PluginRecord;
  reload: () => void;
}) {
  const t = useTranslations('library');
  const locale = useLocale();
  const { libraryIndex } = useShellServices();
  // KD-5: the switch stands where the viewer's list holds the plugin; an administrator on another's plugin has none.
  const row = useStore(
    libraryIndex,
    (state) => state.records?.get(plugin.id) ?? null,
  );
  const [deleting, setDeleting] = useState(false);
  const name = builtinName(plugin, locale);

  // UXRD, focus order: once the plugin is on screen, focus lands on its title.
  useEffect(() => {
    focusShellTarget('page-title');
  }, [plugin.id]);

  return (
    <>
      <PageHeader
        title={name}
        parents={[{ title: t('screen.title'), href: libraryPath() }]}
      >
        {plugin.canShare && <AudienceButton plugin={plugin} onSaved={reload} />}
        {row !== null && <PluginSwitch plugin={row} />}
        {plugin.canDelete && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('row.actions', { name })}
                  className="shrink-0"
                />
              }
            >
              <MoreHorizontalIcon aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-45">
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setDeleting(true)}
              >
                {t('row.deletePlugin')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </PageHeader>
      {plugin.canDelete && (
        <DeleteRecordDialog
          record={plugin}
          open={deleting}
          onOpenChange={setDeleting}
          leaveToLibrary
        />
      )}
      <RecordLabel variant="under" summary={plugin} showVersion />
      {plugin.canEdit ? (
        <LeadPlugin plugin={plugin} reload={reload} />
      ) : (
        <RecipientPlugin plugin={plugin} enabled={row?.enabled === true} />
      )}
    </>
  );
}

/**
 * PL-01 "Who can see it: …" (MC-21) opens SH-01: an administrator in its administrator's variant, the lead without that
 * right in the lead's (KD-6). After a save the page is read again.
 */
function AudienceButton({
  plugin,
  onSaved,
}: {
  plugin: PluginRecord;
  onSaved: () => void;
}) {
  const t = useTranslations('library');
  const locale = useLocale();
  const { currentUser } = useShellServices();
  const isAdmin = useStore(
    currentUser,
    (state) => state.user?.isAdmin === true,
  );
  const [open, setOpen] = useState(false);
  const holders = audienceText(t, plugin.audience, locale);
  const text =
    holders === null
      ? t('share.buttonOnlyYou')
      : t('share.button', { holders });
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        title={text}
        className="min-w-0 max-w-full md:max-w-80"
        onClick={() => setOpen(true)}
      >
        <span className="truncate">{text}</span>
      </Button>
      <ShareDialog
        plugin={plugin}
        variant={isAdmin ? 'admin' : 'lead'}
        open={open}
        onOpenChange={setOpen}
        onSaved={onSaved}
      />
    </>
  );
}

/** The base of a plugin: what the lead edits in the page's form and sends with a release (KD-2). */
type Base = { name: string; description: string; servers: readonly string[] };

const baseOf = (plugin: PluginRecord): Base => ({
  name: plugin.name,
  description: plugin.description,
  servers: plugin.content.servers,
});

const sameBase = (a: Base, b: Base): boolean =>
  a.name === b.name &&
  a.description === b.description &&
  a.servers.length === b.servers.length &&
  a.servers.every((server) => b.servers.includes(server));

/** Moves focus to the element once `ready` holds after a re-read (UXRD, focus after actions). */
function useFocusWhen(ready: boolean, target: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (ready) target.current?.focus();
  }, [ready, target]);
}

/**
 * The lead's and an administrator's part of the page (PL-02 – PL-06). The base is an unsaved form under `leaveGuard`
 * until "Release version {N}" sends it (KD-2). Every action re-reads the page, and those of KD-3 `libraryIndex` too.
 */
function LeadPlugin({
  plugin,
  reload,
}: {
  plugin: PluginRecord;
  reload: () => void;
}) {
  const t = useTranslations('library');
  const tPage = useTranslations('library.pluginPage');
  const tErrors = useTranslations('errors');
  const format = useFormatter();
  const locale = useLocale();
  const { libraryIndex, leaveGuard } = useShellServices();
  const composition = plugin.composition;
  const versions = composition?.versions ?? [];

  // The form follows a re-read plugin while it holds no edit of its own.
  const saved = baseOf(plugin);
  const [shownSaved, setShownSaved] = useState(saved);
  const [form, setForm] = useState(saved);
  if (!sameBase(shownSaved, saved)) {
    setShownSaved(saved);
    if (sameBase(form, shownSaved)) setForm(saved);
  }
  const dirty = !sameBase(form, saved);

  const [errors, setErrors] = useState<
    Partial<Record<'name' | 'description', ReactNode>>
  >({});
  const [formError, setFormError] = useState<ReactNode>(null);
  const [releasing, setReleasing] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<{
    id: string;
    names: string[];
  } | null>(null);
  // The version whose "Version {N} is active" takes focus once the re-read shows it.
  const [focusVersion, setFocusVersion] = useState<number | null>(null);
  const activeRef = useRef<HTMLParagraphElement>(null);
  const baseRef = useRef<HTMLDivElement>(null);
  const reasonId = useId();
  useFocusWhen(focusVersion === plugin.version, activeRef);

  const heldName = builtinName(plugin, locale);
  useEffect(() => {
    if (dirty) leaveGuard.hold(SCREEN_EDIT, { kind: 'record', name: heldName });
    else leaveGuard.release(SCREEN_EDIT);
  }, [dirty, heldName, leaveGuard]);
  useEffect(() => () => leaveGuard.release(SCREEN_EDIT), [leaveGuard]);

  const active = versions.find((version) => version.active);
  const activeVersion = active?.version ?? plugin.version;
  const nextVersion =
    Math.max(activeVersion, ...versions.map((version) => version.version)) + 1;
  const rollbackTo = versions
    .map((version) => version.version)
    .filter((version) => version < activeVersion)
    .reduce<number | null>(
      (best, version) => (best === null || version > best ? version : best),
      null,
    );
  const drafts =
    composition?.records.filter((record) => record.draft !== null).length ?? 0;
  const releasable = drafts > 0 || dirty;
  const busy = releasing || rollingBack;

  async function release(): Promise<void> {
    if (busy || !releasable) return;
    const checked = validateRecordText(form);
    setErrors(checked);
    setFormError(null);
    if (Object.keys(checked).length > 0) {
      baseRef.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
      return;
    }
    const sent: Base = {
      name: form.name.trim(),
      description: form.description.trim(),
      servers: form.servers,
    };
    setReleasing(true);
    try {
      const result = await recordAction(
        {
          recordId: plugin.id,
          kind: 'plugin',
          action: 'release',
          version: plugin.version,
        },
        () =>
          libraryApi.save(plugin.id, {
            kind: 'plugin',
            name: sent.name,
            description: sent.description,
            version: plugin.version,
            content: { servers: [...sent.servers] },
          }),
      );
      setForm(sent);
      setFocusVersion(result.version);
      toast.success(tPage('released', { version: result.version }));
      void libraryIndex.refresh();
    } catch (cause) {
      // `recordAction` has logged the refusal; the form stays, the plugin is re-read (Flow 1).
      const refusal = describeLibraryError(tErrors, cause, {
        where: 'plugin_release',
        name: sent.name,
        admin: !plugin.mine,
      });
      if (refusal.place.at === 'field' && refusal.place.field === 'name')
        setErrors({ name: refusal.text });
      else setFormError(refusal.text);
    } finally {
      setReleasing(false);
      reload();
    }
  }

  async function rollback(): Promise<void> {
    try {
      const result = await recordAction(
        {
          recordId: plugin.id,
          kind: 'plugin',
          action: 'rollback',
          version: plugin.version,
        },
        () => libraryApi.rollback(plugin.id, plugin.version),
      );
      setFocusVersion(result.version);
      toast.success(tPage('rolledBack', { version: result.version }));
      void libraryIndex.refresh();
    } finally {
      reload();
    }
  }

  const onAdded = (result: CopyResult): void => {
    setAdded({
      id: result.record.id,
      names: droppedNames(result, libraryIndex.getState().records),
    });
    void libraryIndex.refresh();
    reload();
  };

  return (
    <>
      <div ref={baseRef} className="flex flex-col gap-4">
        <TextInput
          label={t('fields.name')}
          value={form.name}
          maxLength={RECORD_NAME_MAX_LENGTH}
          error={errors.name}
          onChange={(name) => {
            setForm((current) => ({ ...current, name }));
            setErrors((current) => ({ ...current, name: undefined }));
          }}
        />
        <TextInput
          label={t('fields.description')}
          value={form.description}
          maxLength={RECORD_DESCRIPTION_MAX_LENGTH}
          error={errors.description}
          multiline
          onChange={(description) => {
            setForm((current) => ({ ...current, description }));
            setErrors((current) => ({ ...current, description: undefined }));
          }}
        />
      </div>
      <section className="border-border bg-muted flex flex-col gap-3 rounded-lg border p-4">
        {formError !== null && <FormError>{formError}</FormError>}
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className={cn(CAPTION, 'text-muted-foreground flex flex-col')}>
            <p
              ref={activeRef}
              tabIndex={-1}
              role="status"
              className="text-foreground rounded-sm font-medium tabular-nums"
            >
              {tPage('active', {
                version: activeVersion,
                date:
                  active === undefined
                    ? ''
                    : formatDay(format, active.createdAt),
              })}
            </p>
            <p>{tPage('drafts', { count: drafts })}</p>
          </div>
          <div className="flex flex-col gap-2 md:flex-row">
            <Button
              size="sm"
              aria-disabled={!releasable || busy || undefined}
              aria-describedby={releasable ? undefined : reasonId}
              title={
                releasable
                  ? undefined
                  : tPage('nothingToRelease', { version: activeVersion })
              }
              onClick={() => void release()}
              className={cn(
                'w-full md:w-auto',
                (!releasable || busy) && 'opacity-50',
              )}
            >
              {releasing && (
                <LoaderCircle aria-hidden className="animate-spin" />
              )}
              {tPage('release', { version: nextVersion })}
            </Button>
            {rollbackTo !== null && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => setRollingBack(true)}
                className="w-full md:w-auto"
              >
                {tPage('rollback', { version: rollbackTo })}
              </Button>
            )}
          </div>
        </div>
        {!releasable && (
          <p id={reasonId} className="sr-only">
            {tPage('nothingToRelease', { version: activeVersion })}
          </p>
        )}
      </section>
      {rollbackTo !== null && (
        <ConfirmDialog
          open={rollingBack}
          onOpenChange={setRollingBack}
          title={tPage('rollbackTitle', {
            name: heldName,
            version: rollbackTo,
          })}
          body={tPage('rollbackBody', { version: rollbackTo })}
          confirmLabel={tPage('rollbackConfirm')}
          confirmVariant="default"
          onConfirm={rollback}
          // `recordAction` has logged the refusal.
          refusalText={(cause) =>
            describeLibraryError(tErrors, cause, {
              where: 'plugin_release',
              admin: !plugin.mine,
            }).text
          }
        />
      )}
      <Composition
        plugin={plugin}
        added={added}
        onAdd={() => setAdding(true)}
        onOpenAdded={() => setAdded(null)}
        reload={reload}
      />
      <AddToPluginDialog
        plugin={{ id: plugin.id, name: heldName }}
        onAdded={onAdded}
        open={adding}
        onOpenChange={setAdding}
      />
      <Servers
        composition={composition}
        servers={form.servers}
        onChange={(servers) => setForm((current) => ({ ...current, servers }))}
      />
      <Versions versions={versions} />
    </>
  );
}

/**
 * PL-04: the composition by kind with the draft marks, "Open" and the row's menu. After an addition the new row
 * takes focus and, when the copy lost links, carries MC-18 (Flow 3).
 */
function Composition({
  plugin,
  added,
  onAdd,
  onOpenAdded,
  reload,
}: {
  plugin: PluginRecord;
  added: { id: string; names: string[] } | null;
  onAdd: () => void;
  onOpenAdded: () => void;
  reload: () => void;
}) {
  const tPage = useTranslations('library.pluginPage');
  const headingId = useId();
  const records = plugin.composition?.records ?? [];
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="text-sm leading-5 font-medium">
          {tPage('composition')}
        </h2>
        <Button variant="outline" size="sm" onClick={onAdd}>
          {tPage('addOwn')}
        </Button>
      </div>
      {records.length === 0 ? (
        <p className="text-muted-foreground text-sm leading-5">
          {tPage('empty')}
        </p>
      ) : (
        COMPOSITION_KINDS.map((kind) => {
          const rows = records.filter((record) => record.kind === kind);
          if (rows.length === 0) return null;
          return (
            <div key={kind} className="flex flex-col gap-1">
              <h3 className={cn(CAPTION, 'text-muted-foreground font-medium')}>
                {tPage('kindGroup', { kind, count: rows.length })}
              </h3>
              <ul className="flex flex-col">
                {rows.map((row) => (
                  <CompositionLine
                    key={row.id}
                    row={row}
                    lost={added?.id === row.id ? added.names : null}
                    onOpenAdded={onOpenAdded}
                    reload={reload}
                  />
                ))}
              </ul>
            </div>
          );
        })
      )}
    </section>
  );
}

function CompositionLine({
  row,
  lost,
  onOpenAdded,
  reload,
}: {
  row: CompositionRow;
  /** The links the copy just added lost; `null` — not the row just added. */
  lost: string[] | null;
  onOpenAdded: () => void;
  reload: () => void;
}) {
  const t = useTranslations('library');
  const tPage = useTranslations('library.pluginPage');
  const tErrors = useTranslations('errors');
  const lineRef = useRef<HTMLLIElement>(null);
  const actionsRef = useRef<HTMLButtonElement>(null);
  const [removing, setRemoving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const removed = row.draft === 'removed';
  const Icon = RECORD_KIND_ICON[row.kind];
  const openLabel =
    row.kind === 'deep_agent' ? tPage('openCard') : tPage('open');
  useFocusWhen(lost !== null, lineRef);

  async function remove(): Promise<void> {
    try {
      await recordAction(
        { recordId: row.id, kind: row.kind, action: 'delete', version: null },
        () => libraryApi.remove(row.id),
      );
    } finally {
      reload();
    }
  }

  async function restore(): Promise<void> {
    if (restoring) return;
    setRestoring(true);
    setError(null);
    try {
      await recordAction(
        { recordId: row.id, kind: row.kind, action: 'restore', version: null },
        () => libraryApi.restore(row.id),
      );
    } catch (cause) {
      // `recordAction` has logged the refusal.
      setError(
        describeLibraryError(tErrors, cause, { where: 'plugin_release' }).text,
      );
    } finally {
      setRestoring(false);
      reload();
    }
  }

  return (
    <li
      ref={lineRef}
      tabIndex={-1}
      className="border-border flex flex-col gap-2 border-b py-2 last:border-b-0"
    >
      <div className="flex items-center gap-2">
        <Icon
          aria-hidden
          className={cn(
            'size-4 shrink-0',
            removed ? 'text-muted-foreground' : 'text-foreground',
          )}
        />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={cn(
              'min-w-0 truncate text-sm leading-5 font-medium',
              removed ? 'text-muted-foreground' : 'text-foreground',
            )}
          >
            {row.name}
          </span>
          {row.draft !== null && (
            <StateBadge state={removed ? 'off' : 'neutral'}>
              {tPage('draft', { draft: row.draft })}
            </StateBadge>
          )}
        </div>
        <ShellLink
          href={recordPath(row.id)}
          aria-label={tPage('openNamed', { name: row.name })}
          className={buttonVariants({
            variant: 'ghost',
            size: 'sm',
          })}
        >
          {openLabel}
        </ShellLink>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                ref={actionsRef}
                variant="ghost"
                size="icon-sm"
                aria-label={t('row.actions', { name: row.name })}
                disabled={restoring}
                className="shrink-0"
              />
            }
          >
            {restoring ? (
              <LoaderCircle aria-hidden className="animate-spin" />
            ) : (
              <MoreHorizontalIcon aria-hidden />
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-45">
            {removed ? (
              <DropdownMenuItem onClick={() => void restore()}>
                {tPage('restore')}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setRemoving(true)}
              >
                {tPage('remove')}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {error !== null && (
        <p role="alert" className={cn(CAPTION, 'text-destructive')}>
          {error}
        </p>
      )}
      {lost !== null && lost.length > 0 && (
        <FormWarning>
          <p>
            {t('addToPlugin.dropped', {
              name: row.name,
              names: lost.join(', '),
              kind: row.kind,
            })}
          </p>
          <ShellLink
            href={recordPath(row.id)}
            onClick={onOpenAdded}
            className="text-foreground underline underline-offset-2"
          >
            {row.kind === 'deep_agent'
              ? t('addToPlugin.openCard')
              : t('addToPlugin.openInEditor')}
          </ShellLink>
        </FormWarning>
      )}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={tPage('removeTitle', { name: row.name })}
        body={tPage('removeBody')}
        confirmLabel={tPage('removeConfirm')}
        onConfirm={remove}
        returnFocus={actionsRef}
        // `recordAction` has logged the refusal.
        refusalText={(cause) =>
          describeLibraryError(tErrors, cause, { where: 'plugin_release' }).text
        }
      />
    </li>
  );
}

/**
 * PL-05: the systems the plugin's records need, each named by the agents that need it, and those the lead added by
 * hand with «✕». "Add system" offers only the systems the lead may use himself (DD, Out of scope). The hand-added
 * list is part of the base: it goes with the release (KD-2).
 */
function Servers({
  composition,
  servers,
  onChange,
}: {
  composition: PluginComposition | null;
  servers: readonly string[];
  onChange: (servers: string[]) => void;
}) {
  const tPage = useTranslations('library.pluginPage');
  const headingId = useId();
  const hintId = useId();
  const inputId = useId();
  const choices = useResource(libraryApi.choices, 'choices', 'library');
  const needed = new Map(
    (composition?.servers ?? [])
      .filter((server) => server.records.length > 0)
      .map((server) => [server.name, server.records]),
  );
  const shown = [...new Set([...needed.keys(), ...servers])].sort();
  const offered = (choices.data?.servers ?? []).filter(
    (server) => !shown.includes(server),
  );

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-sm leading-5 font-medium">
        {tPage('servers', { count: shown.length })}
      </h2>
      <p id={hintId} className={cn(CAPTION, 'text-muted-foreground')}>
        {tPage('serversHint')}
      </p>
      {shown.length > 0 && (
        <ul className="flex flex-col">
          {shown.map((server) => {
            const records = needed.get(server);
            const manual = servers.includes(server);
            return (
              <li
                key={server}
                className="border-border flex items-center gap-2 border-b py-2 last:border-b-0"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-x-2 md:flex-row md:items-baseline">
                  <span className="text-foreground text-sm leading-5">
                    {server}
                  </span>
                  <span className={cn(CAPTION, 'text-muted-foreground')}>
                    {records === undefined
                      ? tPage('manual')
                      : tPage('neededBy', { names: records.join(', ') })}
                  </span>
                </div>
                {manual && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={tPage('removeServer', { server })}
                    onClick={() =>
                      onChange(servers.filter((item) => item !== server))
                    }
                    className="shrink-0"
                  >
                    <X aria-hidden />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={inputId}
          className="text-foreground text-sm leading-5 font-medium"
        >
          {tPage('addServer')}
        </label>
        <Combobox.Root
          items={offered}
          value={null}
          onValueChange={(next: string | null) => {
            if (next !== null) onChange([...servers, next]);
          }}
        >
          <Combobox.Input
            id={inputId}
            render={<Input className="max-w-90 text-sm md:text-sm" />}
            placeholder={tPage('findServer')}
            aria-describedby={hintId}
          />
          <Combobox.Portal>
            <Combobox.Positioner sideOffset={4} className="isolate z-50">
              <Combobox.Popup className="bg-popover text-popover-foreground ring-foreground/10 max-h-[min(var(--available-height),16rem)] w-(--anchor-width) overflow-y-auto rounded-lg p-1 shadow-md ring-1">
                <Combobox.Empty
                  className={cn(
                    CAPTION,
                    'text-muted-foreground px-2 py-1.5 empty:hidden',
                  )}
                >
                  {tPage('noServers')}
                </Combobox.Empty>
                <Combobox.List>
                  {(server: string) => (
                    <Combobox.Item
                      key={server}
                      value={server}
                      className="data-highlighted:bg-accent data-highlighted:text-accent-foreground flex cursor-default items-center rounded-md px-2 py-1 text-sm outline-hidden select-none touch:min-h-10"
                    >
                      {server}
                    </Combobox.Item>
                  )}
                </Combobox.List>
              </Combobox.Popup>
            </Combobox.Positioner>
          </Combobox.Portal>
        </Combobox.Root>
      </div>
    </section>
  );
}

/** PL-06: newest first, the last five and "Show all"; "Active" at the active one. Lines only inform. */
function Versions({
  versions,
}: {
  versions: NonNullable<PluginComposition['versions']>;
}) {
  const tPage = useTranslations('library.pluginPage');
  const format = useFormatter();
  const headingId = useId();
  const [all, setAll] = useState(false);
  if (versions.length === 0) return null;
  const shown = all ? versions : versions.slice(0, VERSIONS_SHOWN);
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-sm leading-5 font-medium">
        {tPage('versions')}
      </h2>
      <ul className="flex flex-col gap-1">
        {shown.map((version) => {
          const date = format.dateTime(new Date(version.createdAt), 'dayTime');
          return (
            <li
              key={version.version}
              className="flex flex-wrap items-center justify-between gap-x-2 text-sm leading-5"
            >
              <span className="text-foreground tabular-nums">
                {version.author === null
                  ? tPage('versionLineAnon', { version: version.version, date })
                  : tPage('versionLine', {
                      version: version.version,
                      who: version.author.name,
                      date,
                    })}
              </span>
              {version.active && (
                <StateBadge state="ok">{tPage('activeBadge')}</StateBadge>
              )}
            </li>
          );
        })}
      </ul>
      {!all && versions.length > VERSIONS_SHOWN && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setAll(true)}
          className="w-fit"
        >
          {tPage('showAll')}
        </Button>
      )}
    </section>
  );
}

/**
 * PL-07: the recipient reads the plugin — MC-22, the description, the records by kind (links only while the plugin is
 * on, AC-24.1) and the systems with "not available to you" (AC-19.3). No lead's controls, versions or unreleased records
 * (AC-17.2).
 */
function RecipientPlugin({
  plugin,
  enabled,
}: {
  plugin: PluginRecord;
  enabled: boolean;
}) {
  const t = useTranslations('library');
  const tPage = useTranslations('library.pluginPage');
  const note = recipientNote(plugin);
  const records = plugin.composition?.records ?? [];
  const missing = new Set(
    plugin.missingRights.flatMap((right) => right.servers),
  );
  const servers = (plugin.composition?.servers ?? []).map(
    (server) => server.name,
  );
  return (
    <>
      {note !== null && <RecipientNoteView note={note} />}
      <dl className="flex flex-col gap-3 text-sm leading-5">
        <DefinitionLine term={t('fields.description')}>
          {plugin.description}
        </DefinitionLine>
        {COMPOSITION_KINDS.map((kind) => {
          const rows = records.filter((record) => record.kind === kind);
          if (rows.length === 0) return null;
          return (
            <DefinitionLine key={kind} term={tPage('kindTitle', { kind })}>
              {rows.map((row, index) => (
                <span key={row.id}>
                  {index > 0 && ' · '}
                  {enabled ? (
                    <Link
                      href={recordPath(row.id)}
                      className="rounded-sm underline underline-offset-2"
                    >
                      {row.name}
                    </Link>
                  ) : (
                    row.name
                  )}
                </span>
              ))}
            </DefinitionLine>
          );
        })}
        {servers.length > 0 && (
          <DefinitionLine term={tPage('serversTitle')}>
            {servers.map((server, index) => (
              <span key={server} className="inline-flex items-center gap-1.5">
                {index > 0 && ' · '}
                {server}
                {missing.has(server) && (
                  <StateBadge state="off">{tPage('unavailable')}</StateBadge>
                )}
              </span>
            ))}
          </DefinitionLine>
        )}
      </dl>
    </>
  );
}

function DefinitionLine({
  term,
  children,
}: {
  term: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5 md:flex-row md:gap-4">
      <dt className="text-muted-foreground shrink-0 md:w-32">{term}</dt>
      <dd className="text-foreground min-w-0 wrap-break-word">{children}</dd>
    </div>
  );
}
