'use client';

import { useId, useState, type MouseEvent, type Ref } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import {
  CircleMinus,
  LoaderCircle,
  MoreHorizontalIcon,
  Package,
  type LucideIcon,
} from 'lucide-react';
import type {
  PluginComposition,
  RecordKind,
  RecordSummary,
} from '@overture-os/contracts';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { useAdminRight } from '@/lib/shell/use-admin-right';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { formatModel } from '@/lib/agent-format';
import { builtinName } from '@/i18n/builtin-name';
import type { LibraryTranslator } from '@/i18n/catalog';
import { canUseInChat, hasHolders } from '@/features/library/record-rules';
import { adminRecordPath, recordPath } from '@/lib/shell-route';
import { useCopyRecord } from './copy-record';
import { DeleteRecordDialog } from './delete-record-dialog';
import { AddToPluginDialog, useLedPlugins } from './plugins/plugin-dialogs';
import { PluginSwitch } from './plugins/plugin-page';
import { RECORD_KIND_ICON, RecordLabel } from './record-label';
import { useInChat } from './use-in-chat';

/** Systems a note names before "and {N} more" (library-row.md, Content Rules). */
const NAMED_SYSTEMS = 3;

/** The unavailable systems, the first `NAMED_SYSTEMS` by name and "and {N} more" for the rest. */
function systemsText(
  t: LibraryTranslator,
  servers: readonly string[],
  kind: RecordKind,
): string {
  const names = servers.slice(0, NAMED_SYSTEMS).join(', ');
  const rest = Math.max(servers.length - NAMED_SYSTEMS, 0);
  return t('row.systems', { count: servers.length, names, rest, kind });
}

/** MC-10 "1 agent · 2 skills · Sentry, Jira": the released records by kind, then the plugin's systems. */
function compositionText(
  t: LibraryTranslator,
  composition: PluginComposition,
): string {
  // A record the lead added after the release is not the recipients' yet.
  const released = composition.records.filter(
    (record) => record.draft !== 'new',
  );
  const count = (kind: RecordKind): number =>
    released.filter((record) => record.kind === kind).length;
  const parts = [
    ...(count('agent') > 0
      ? [t('plugin.agents', { count: count('agent') })]
      : []),
    ...(count('deep_agent') > 0
      ? [t('plugin.deepAgents', { count: count('deep_agent') })]
      : []),
    ...(count('skill') > 0
      ? [t('plugin.skills', { count: count('skill') })]
      : []),
  ];
  const servers = composition.servers.map((server) => server.name);
  if (servers.length > 0)
    parts.push(
      t('plugin.servers', {
        names: servers.slice(0, NAMED_SYSTEMS).join(', '),
        rest: Math.max(servers.length - NAMED_SYSTEMS, 0),
      }),
    );
  return parts.join(' · ');
}

type RowNote = { icon: LucideIcon; text: string };

/** The row's notes (library-row.md, States): what will happen when the viewer runs the record. */
function rowNotes(t: LibraryTranslator, record: RecordSummary): RowNote[] {
  const notes: RowNote[] = [];
  // The record's and its subagents' systems together: the viewer's run works without each of them.
  const servers = [
    ...new Set(record.missingRights.flatMap((right) => right.servers)),
  ];
  if (servers.length > 0)
    notes.push({
      icon: CircleMinus,
      text: systemsText(t, servers, record.kind),
    });
  const model = record.missingRights.find(
    (right) => right.subagent === null && right.model !== null,
  )?.model;
  if (model != null) {
    notes.push({
      icon: CircleMinus,
      text: t('row.modelUnavailable', {
        model: formatModel(model),
        kind: record.kind,
      }),
    });
  }
  return notes;
}

export type LibraryRowProps = {
  record: RecordSummary;
  /** `false` in "Mine": the source is plain from the group. */
  showSource: boolean;
};

/**
 * One record of the library (library-row.md): kind icon, record label, kind and description, the notes of
 * MC-2 and the menu. "Use in chat" follows the web's rule and is absent where the rule says no;
 * "Delete" exists only on the viewer's own record and by its flag (Invariant 3). Text written by other
 * users is rendered as text only.
 */
export function LibraryRow({ record, showSource }: LibraryRowProps) {
  if (record.kind === 'plugin') return <PluginRow record={record} />;
  return <RecordRow record={record} showSource={showSource} />;
}

/**
 * The background of a row opens the page for a mouse or a touch; the keyboard has the name's link. Menus and
 * dialogs are portalled: their clicks reach this handler through React but not the row's DOM.
 */
export function useOpenFromRow(href: string) {
  const router = useRouter();
  return (event: MouseEvent<HTMLLIElement>): void => {
    const target = event.target;
    if (!(target instanceof Element) || !event.currentTarget.contains(target))
      return;
    if (target.closest('a, button, label, [role="switch"]') !== null) return;
    router.push(href);
  };
}

/** A row of the list card (library-row, Anatomy): 12 px above and below, rows split by `--border`. */
export const ROW_CLASS =
  'border-border -mx-4 flex cursor-pointer items-start gap-2 border-b px-4 py-3 last:border-b-0 hover:bg-state-hover';

function RowNotes({ notes }: { notes: RowNote[] }) {
  if (notes.length === 0) return null;
  return (
    <ul className="flex flex-col gap-0.5">
      {notes.map(({ icon: Icon, text }) => (
        <li
          key={text}
          className="text-muted-foreground flex items-start gap-1.5 text-caption"
        >
          <Icon aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}

/** The description; the row's icon shows the kind, which only a screen reader hears in words. */
export function KindLine({ record }: { record: RecordSummary }) {
  const t = useTranslations('library');
  return (
    <p className="text-foreground line-clamp-2 text-ui">
      <span className="sr-only">{t('kind', { kind: record.kind })} · </span>
      {record.description}
    </p>
  );
}

function RecordRow({ record, showSource }: LibraryRowProps) {
  const router = useRouter();
  const inChat = useInChat();
  const copy = useCopyRecord();
  const [deleting, setDeleting] = useState(false);
  const [adding, setAdding] = useState(false);
  const errorId = useId();
  const openFromRow = useOpenFromRow(recordPath(record.id));
  const KindIcon = RECORD_KIND_ICON[record.kind];
  const t = useTranslations('library');
  const locale = useLocale();
  const name = builtinName(record, locale);
  const notes = rowNotes(t, record);
  // KD-10: one's own record goes into a plugin the viewer leads; a plugin's record is copied to oneself first.
  const addable =
    useLedPlugins().length > 0 && record.mine && record.plugin === null;

  return (
    <li onClick={openFromRow} className={ROW_CLASS}>
      <KindIcon
        aria-hidden
        className="text-muted-foreground mt-0.5 size-4 shrink-0"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <RecordLabel
          variant="row"
          summary={record}
          href={recordPath(record.id)}
          showSource={showSource}
        />
        <KindLine record={record} />
        <RowNotes notes={notes} />
        {copy.error !== null && (
          <p
            id={errorId}
            role="alert"
            className="text-destructive text-caption"
          >
            {copy.error}
          </p>
        )}
      </div>
      <RowMenu
        record={record}
        name={name}
        pending={copy.pending}
        describedBy={copy.error === null ? undefined : errorId}
        addable={addable}
        onUseInChat={() => {
          if (canUseInChat(record))
            inChat({ record: { id: record.id, kind: record.kind, name } });
        }}
        onRefine={() =>
          inChat({ text: t('editor.header.refineTemplate', { name }) })
        }
        onOpen={() => router.push(recordPath(record.id))}
        onOpenInPanel={() => router.push(adminRecordPath('library', record.id))}
        onAddToPlugin={() => setAdding(true)}
        onCopy={() => copy.copy(record)}
        onDelete={() => setDeleting(true)}
      />
      {copy.dialog}
      {addable && (
        <AddToPluginDialog
          record={record}
          open={adding}
          onOpenChange={setAdding}
        />
      )}
      {record.mine && record.canDelete && (
        <DeleteRecordDialog
          record={record}
          open={deleting}
          onOpenChange={setDeleting}
        />
      )}
    </li>
  );
}

/**
 * The row of a plugin (library-row.md; plugins UXRD LB-11, MC-10): who leads it and its version, its kind
 * and description, what it holds, the systems the viewer lacks, the switch and the menu — "Open", and to its lead
 * "Delete plugin" (MC-24).
 */
function PluginRow({ record }: { record: RecordSummary }) {
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const openFromRow = useOpenFromRow(recordPath(record.id));
  const t = useTranslations('library');
  const locale = useLocale();
  const name = builtinName(record, locale);
  const notes = rowNotes(t, record);
  const composition =
    record.composition === null ? '' : compositionText(t, record.composition);

  return (
    // 360 px: the switch and the menu go to a second line, so the label, description and notes keep the width.
    <li onClick={openFromRow} className={cn(ROW_CLASS, 'max-sm:flex-wrap')}>
      <Package
        aria-hidden
        className="text-muted-foreground mt-0.5 size-4 shrink-0"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <RecordLabel
          variant="row"
          summary={record}
          href={recordPath(record.id)}
          showVersion
        />
        <KindLine record={record} />
        {composition !== '' && (
          <p className="text-muted-foreground text-caption">{composition}</p>
        )}
        <RowNotes notes={notes} />
      </div>
      <div className="flex shrink-0 items-start gap-2 max-sm:basis-full max-sm:justify-end">
        <PluginSwitch plugin={record} />
        <DropdownMenu>
          <MenuTrigger name={name} />
          <DropdownMenuContent align="end" className="w-auto min-w-45">
            <DropdownMenuItem
              onClick={() => router.push(recordPath(record.id))}
            >
              {t('open')}
            </DropdownMenuItem>
            {record.canDelete && (
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setDeleting(true)}
              >
                {t('row.deletePlugin')}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {record.canDelete && (
        <DeleteRecordDialog
          record={record}
          open={deleting}
          onOpenChange={setDeleting}
        />
      )}
    </li>
  );
}

export function MenuTrigger({
  name,
  pending = false,
  describedBy,
  ref,
}: {
  name: string;
  pending?: boolean;
  describedBy?: string;
  /** The button, for a dialog that returns focus to it. */
  ref?: Ref<HTMLButtonElement>;
}) {
  const t = useTranslations('library');
  return (
    <DropdownMenuTrigger
      ref={ref}
      render={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('row.actions', { name })}
          aria-describedby={describedBy}
          disabled={pending}
          className="shrink-0"
        />
      }
    >
      {pending ? (
        <LoaderCircle aria-hidden className="animate-spin" />
      ) : (
        <MoreHorizontalIcon aria-hidden />
      )}
    </DropdownMenuTrigger>
  );
}

type RowMenuProps = {
  record: RecordSummary;
  /** The record's name as the page shows it. */
  name: string;
  pending: boolean;
  describedBy: string | undefined;
  /** "Add to plugin" (MC-13): the viewer leads a plugin and the record is their own. */
  addable: boolean;
  onUseInChat: () => void;
  /** "Refine in chat" of one's own deep agent (deep-agents UXRD DA-01). */
  onRefine: () => void;
  onOpen: () => void;
  onAddToPlugin: () => void;
  onCopy: () => void;
  onDelete: () => void;
  onOpenInPanel: () => void;
};

function RowMenu({
  record,
  name,
  pending,
  describedBy,
  addable,
  ...on
}: RowMenuProps) {
  const t = useTranslations('library');
  // The agent's own item is in its editor (library-row.md).
  const refinable = record.mine && record.kind === 'deep_agent';
  const shared = hasHolders(record.audience);
  // A company record changes only in the panel: an administrator gets the way there (library-row.md).
  const inPanel = useAdminRight() === 'admin' && record.author === null;
  return (
    <DropdownMenu>
      <MenuTrigger name={name} pending={pending} describedBy={describedBy} />
      <DropdownMenuContent align="end" className="w-auto min-w-45">
        {canUseInChat(record) && (
          <DropdownMenuItem onClick={on.onUseInChat}>
            {t('row.useInChat')}
          </DropdownMenuItem>
        )}
        {refinable && (
          // deep-agents KD-9: the chat does not change a record others see (MC-26).
          <DropdownMenuItem
            onClick={on.onRefine}
            disabled={shared}
            title={shared ? t('editor.header.refineShared') : undefined}
          >
            {t('editor.header.refine')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={on.onOpen}>{t('open')}</DropdownMenuItem>
        {addable && (
          <DropdownMenuItem onClick={on.onAddToPlugin}>
            {t('row.addToPlugin')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={on.onCopy}>{t('row.copy')}</DropdownMenuItem>
        {record.mine && record.canDelete && (
          <DropdownMenuItem variant="destructive" onClick={on.onDelete}>
            {t('row.delete')}
          </DropdownMenuItem>
        )}
        {inPanel && (
          <DropdownMenuItem onClick={on.onOpenInPanel}>
            {t('row.openInPanel')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
