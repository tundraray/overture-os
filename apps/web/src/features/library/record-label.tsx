'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import {
  Bot,
  LayoutGrid,
  Package,
  ScrollText,
  Workflow,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import type {
  ChipRecord,
  RecordKind,
  RecordSummary,
  RunOrigin,
} from '@overture-os/contracts';
import { StateBadge } from '@/components/state-badge';
import { useShellServices } from '@/lib/shell/shell-services';
import { builtinName, builtinRoleName } from '@/i18n/builtin-name';
import type { LibraryTranslator } from '@/i18n/catalog';
import type { Locale } from '@/i18n/pick-locale';
import { cn } from '@/lib/utils';
import { sharedWithViewer } from './record-rules';

/**
 * Where the label reads the record from: a library row, or a run's origin — then the name, author
 * and version are the origin's and availability is the live row's of `libraryIndex` — or a message's
 * chip: the name and kind are the chip's, everything else the live row's when the list holds it.
 */
type RecordLabelSource =
  | { summary: RecordSummary; origin?: never; chip?: never }
  | { origin: RunOrigin; summary?: never; chip?: never }
  | { chip: ChipRecord; summary?: never; origin?: never };

type RecordLabelVariant =
  /** The row variant: the label names the record itself. */
  | { variant: 'row'; onRemove?: never }
  /** The under-a-title variant: a caption under another title (a run card, a decision card, the agent tree). */
  | { variant: 'under'; onRemove?: never }
  /** The card variant: the name on its own line, the source and the version under it. */
  | { variant: 'card'; onRemove?: never }
  /** The chip variant: a chosen record that can be removed; the source goes to the hint. */
  | { variant: 'chip'; onRemove: () => void };

export type RecordLabelProps = RecordLabelSource &
  RecordLabelVariant & {
    /** The record page the name links to; no link without it, and none on an unavailable record. */
    href?: string;
    /** "version {N}" — only where the number explains the behaviour (a run card, the agent page). */
    showVersion?: boolean;
    /** `false` — the source is plain from the place ("Mine" in the library, the header of one's own editor). */
    showSource?: boolean;
    className?: string;
  };

type LabelData = {
  name: string;
  kind: RecordKind;
  version: number;
  /** The library list is read and the record is not in it: deleted or closed for the viewer. */
  unavailable: boolean;
  mine: boolean;
  /** The viewer leads the record (`canEdit`): a plugin's owner who lost the right reads it as a recipient. */
  canEdit: boolean;
  /** The record came with the platform (`builtinKey`). */
  builtin: boolean;
  /** `null` — a system record, nobody's; `undefined` — a chip whose row is not read yet. */
  author: string | null | undefined;
  /** The plugin a plugin's record belongs to, by name; `null` — not a plugin's record. */
  plugin: string | null;
  /** A colleague's record opened to the viewer (DA-15), with the viewer's role it is opened to; `null` — not one. */
  shared: { role: string | null } | null;
};

/** The source of MC-14: a word after « · », or the "built-in" or "system" badge. */
type Source = { text: string; badge: boolean };

/**
 * The record label (design-system record-label.md, UXRD MC-17): name and source in plain words, and
 * "unavailable" on a record the list no longer holds. Text written by other users is rendered as
 * text only. A built-in record's name shows in the page's language.
 */
export function RecordLabel(props: RecordLabelProps) {
  const t = useTranslations('library');
  const data = useLabelData(props);
  if (props.variant === 'chip')
    return (
      <RecordChip
        data={data}
        onRemove={props.onRemove}
        className={props.className}
      />
    );

  const showSource = props.showSource ?? true;
  const source = showSource ? sourceOf(t, data) : null;
  const showVersion = props.showVersion === true;
  const spoken = (
    <span className="sr-only">{spokenRest(t, data, showVersion)}</span>
  );
  const href = data.unavailable ? undefined : props.href;

  if (props.variant === 'card')
    return (
      <span className={cn('flex min-w-0 flex-col gap-0.5', props.className)}>
        <LabelName
          name={data.name}
          href={href}
          className="text-foreground max-w-full self-start text-ui font-medium"
        />
        {spoken}
        {(source !== null || showVersion) && (
          <span
            aria-hidden
            className="text-muted-foreground text-caption break-words"
          >
            {source?.badge === true ? (
              <StateBadge variant="source">{source.text}</StateBadge>
            ) : (
              source?.text
            )}
            {source !== null && showVersion && ' · '}
            {showVersion && (
              <span className="whitespace-nowrap tabular-nums">
                {t('label.version', { version: data.version })}
              </span>
            )}
          </span>
        )}
      </span>
    );

  const under = props.variant === 'under';
  const nameClass = under
    ? 'text-muted-foreground'
    : 'text-foreground text-ui font-medium';

  return (
    <span
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1',
        under ? 'text-muted-foreground text-caption font-medium' : 'text-ui',
        props.className,
      )}
    >
      <LabelName name={data.name} href={href} className={nameClass} />
      {spoken}
      {source !== null &&
        (source.badge ? (
          <span aria-hidden className="flex shrink-0 whitespace-nowrap">
            <StateBadge variant="source">{source.text}</StateBadge>
          </span>
        ) : (
          <span
            aria-hidden
            className={cn(
              'shrink-0 whitespace-nowrap',
              !under && 'text-muted-foreground',
            )}
          >
            · {source.text}
          </span>
        ))}
      {data.unavailable && (
        <span aria-hidden className="flex shrink-0 whitespace-nowrap">
          <StateBadge state="off">
            {t('label.unavailable', { kind: data.kind })}
          </StateBadge>
        </span>
      )}
      {showVersion && (
        <span
          aria-hidden
          className="text-muted-foreground text-caption tabular-nums"
        >
          {t('label.version', { version: data.version })}
        </span>
      )}
    </span>
  );
}

/** The name on one line, whole in the hint; a link where the record has a page for the viewer. */
function LabelName({
  name,
  href,
  className,
}: {
  name: string;
  href: string | undefined;
  className: string;
}) {
  if (href === undefined)
    return (
      <span title={name} className={cn(className, 'min-w-0 truncate')}>
        {name}
      </span>
    );
  return (
    <Link
      href={href}
      title={name}
      className={cn(
        className,
        'min-w-0 truncate rounded-sm underline-offset-2 hover:underline',
      )}
    >
      {name}
    </Link>
  );
}

/**
 * The label after a title that already names the record (an app page's header): its source, unless `showSource` is
 * `false`, and its version, read as they show.
 */
export function RecordLabelRest({
  summary,
  showSource,
}: {
  summary: RecordSummary;
  showSource: boolean;
}) {
  const t = useTranslations('library');
  const data = useLabelData({ summary });
  const source = showSource ? sourceOf(t, data) : null;
  return (
    <span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-1.5 text-caption">
      {source !== null && (
        <span className="whitespace-nowrap">· {source.text}</span>
      )}
      <span className="whitespace-nowrap tabular-nums">
        {t('label.version', { version: data.version })}
      </span>
    </span>
  );
}

/** The source alone, under a title that already names the record (an app's consent screen and send card). */
export function RecordSource({ summary }: { summary: RecordSummary }) {
  const t = useTranslations('library');
  const source = sourceOf(t, useLabelData({ summary }));
  if (source === null) return null;
  return (
    <span className="text-muted-foreground text-caption font-medium break-words">
      {source.text}
    </span>
  );
}

function RecordChip({
  data,
  onRemove,
  className,
}: {
  data: LabelData;
  onRemove: () => void;
  className?: string;
}) {
  const t = useTranslations('library');
  const hint = sourceOf(t, data);
  return (
    <Chip
      icon={RECORD_KIND_ICON[data.kind]}
      name={data.name}
      plugin={data.plugin ?? undefined}
      title={hint === null ? data.name : `${data.name} · ${hint.text}`}
      onRemove={onRemove}
      className={className}
    />
  );
}

/**
 * The chip variant, and the action chip with the action's icon and name and no hint; sent — without "✕" (record-label.md).
 * A mention's pill in the field is the same chip with its own names and a narrower name (mention.md, «В поле»).
 */
export function Chip({
  icon: Icon,
  name,
  plugin,
  title,
  label = name,
  removeLabel,
  nameClassName,
  onRemove,
  className,
}: {
  icon: LucideIcon;
  name: string;
  /** A plugin's record names its plugin after the name (record-label.md, the chip variant). */
  plugin?: string;
  title?: string;
  /** The group's accessible name; the name by default. */
  label?: string;
  /** The accessible name of "✕"; record-label's «Remove: {name}» by default. */
  removeLabel?: string;
  nameClassName?: string;
  onRemove?: () => void;
  className?: string;
}) {
  const t = useTranslations('library');
  return (
    <span
      role="group"
      aria-label={label}
      title={title}
      className={cn(
        'bg-muted animate-in fade-in-0 inline-flex h-7 max-w-full items-center gap-1.5 rounded-md py-1 pl-2.5 duration-150',
        onRemove === undefined ? 'pr-2.5' : 'pr-1',
        className,
      )}
    >
      <Icon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
      <span
        className={cn(
          'text-foreground min-w-0 truncate text-ui font-medium',
          nameClassName,
        )}
      >
        {name}
      </span>
      {plugin !== undefined && (
        <span className="text-muted-foreground shrink-0 text-caption">
          · {plugin}
        </span>
      )}
      {onRemove !== undefined && (
        <button
          type="button"
          aria-label={removeLabel ?? t('label.remove', { name })}
          onClick={onRemove}
          className="text-muted-foreground hover:bg-state-hover focus-visible:bg-accent inline-flex size-5 shrink-0 items-center justify-center rounded-sm"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </span>
  );
}

export const RECORD_KIND_ICON: Record<RecordKind, LucideIcon> = {
  agent: Bot,
  deep_agent: Workflow,
  skill: ScrollText,
  plugin: Package,
  app: LayoutGrid,
};

/**
 * MC-14, MC-10 and deep-agents MC-28: a plugin names who leads it, a plugin's record its plugin, one's own record
 * "yours", a colleague's record opened to the viewer "Open to you · by {name}", a record that
 * came with the platform the "built-in" badge, another record without an owner the "system" one; `null` — a chip whose row is not read yet.
 */
function sourceOf(t: LibraryTranslator, data: LabelData): Source | null {
  const word = (text: string): Source => ({ text, badge: false });
  if (data.kind === 'plugin') {
    if (data.mine && data.canEdit) return word(t('label.leadYou'));
    return data.author == null
      ? null
      : word(t('label.lead', { name: data.author }));
  }
  if (data.plugin !== null)
    return word(t('label.plugin', { name: data.plugin }));
  if (data.mine) return word(t('label.mine', { kind: data.kind }));
  if (data.shared !== null && data.author != null)
    return word(
      data.shared.role === null
        ? t('label.shared', { kind: data.kind, name: data.author })
        : t('label.sharedRole', {
            kind: data.kind,
            role: data.shared.role,
            name: data.author,
          }),
    );
  if (data.author !== null) return null;
  return {
    text: t(data.builtin ? 'label.builtin' : 'label.system'),
    badge: true,
  };
}

/** What a screen reader hears after the name, as one phrase (record-label.md, Accessibility). */
function spokenRest(
  t: LibraryTranslator,
  data: LabelData,
  withVersion: boolean,
): string {
  const parts: string[] = [];
  const source = sourceOf(t, data);
  if (data.unavailable) parts.push(t('label.unavailable', { kind: data.kind }));
  else if (data.mine && data.kind !== 'plugin' && data.plugin === null)
    parts.push(t('label.spoken.mine', { kind: data.kind }));
  else if (data.shared !== null && data.author != null)
    parts.push(
      data.shared.role === null
        ? t('label.spoken.shared', { kind: data.kind, name: data.author })
        : t('label.spoken.sharedRole', {
            kind: data.kind,
            role: data.shared.role,
            name: data.author,
          }),
    );
  else if (source !== null) parts.push(source.text);
  if (withVersion)
    parts.push(t('label.spoken.version', { version: data.version }));
  return parts.length === 0 ? '' : `, ${parts.join(', ')}`;
}

/**
 * The live row of a record: `undefined` — not known yet, `null` — not in the library list. A record the read list
 * lacks gets one more read first (it may have been made after the read, as a chat creating an agent) and is
 * `undefined` until that read settles.
 */
export function useLiveRecord(
  recordId: string | null,
): RecordSummary | null | undefined {
  const { libraryIndex } = useShellServices();
  const live = useStore(
    libraryIndex,
    (state): RecordSummary | null | undefined | 'missing' => {
      if (state.records === null) return undefined;
      if (recordId === null) return null;
      const row = state.records.get(recordId);
      if (row !== undefined) return row;
      return state.missingChecked.has(recordId) ? null : 'missing';
    },
  );
  const missingId = live === 'missing' ? recordId : null;
  useEffect(() => {
    if (missingId !== null) libraryIndex.refreshMissing(missingId);
  }, [missingId, libraryIndex]);
  return live === 'missing' ? undefined : live;
}

function useLabelData(props: RecordLabelSource): LabelData {
  const { currentUser } = useShellServices();
  const locale = useLocale();
  // A summary is the live row itself; an origin or a chip looks its record up in the library list.
  const looked = useLiveRecord(
    props.origin?.recordId ?? props.chip?.id ?? null,
  );
  const live = props.summary ?? looked;
  const viewerId = useStore(currentUser, (state) => state.user?.id ?? null);

  if (props.chip !== undefined) {
    // The chip's row is not read yet: no source is known, the name shows as the chip gives it.
    const plugin = live?.plugin ?? null;
    return {
      name: builtinName(
        { builtinKey: live?.builtinKey ?? null, name: props.chip.name, plugin },
        locale,
      ),
      kind: props.chip.kind,
      version: live?.version ?? 0,
      unavailable: live === null,
      mine: live != null && live.mine,
      canEdit: live?.canEdit === true,
      builtin: live != null && live.builtinKey !== null,
      author: live == null ? undefined : (live.author?.name ?? null),
      plugin: plugin?.name ?? null,
      shared: sharedOf(live, locale),
    };
  }
  const header =
    props.summary !== undefined
      ? { ...props.summary, recordId: props.summary.id }
      : { ...props.origin, recordId: props.origin.recordId };

  const mine =
    live != null
      ? live.mine
      : header.author !== null && header.author.id === viewerId;
  // A run's origin has no plugin of its own: the live row names it.
  const plugin = props.summary?.plugin ?? live?.plugin ?? null;
  return {
    name: builtinName({ ...header, plugin }, locale),
    kind: header.kind,
    version: header.version,
    unavailable: live === null,
    mine,
    canEdit: live?.canEdit === true,
    builtin: header.builtinKey !== null,
    author: header.author?.name ?? null,
    plugin: plugin?.name ?? null,
    shared: sharedOf(live, locale),
  };
}

/** DA-15 from the live row: only a record the viewer's library holds is opened to them. */
function sharedOf(
  live: RecordSummary | null | undefined,
  locale: Locale,
): LabelData['shared'] {
  const shared = live == null ? null : sharedWithViewer(live);
  if (shared === null) return null;
  return {
    role: shared.role === null ? null : builtinRoleName(shared.role, locale),
  };
}
