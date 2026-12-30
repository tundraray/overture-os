'use client';

import { useEffect } from 'react';
import { useLocale, useMessages, useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import {
  LanguageSchema,
  type ChipRecord,
  type Language,
  type RecordKind,
  type RecordSummary,
  type RunOrigin,
} from '@overture-os/contracts';

import { cn } from '../../utils';
import { RECORD_KIND_ICON } from '../../composer-records';
import { Chip } from '../../chip';
import { StateBadge } from '../../state-badge';
import { builtinName, builtinRoleName } from '../../builtin-name';
import { AppLink } from '../../app-platform';
import type { LibraryTranslator } from '../../translators';
import { useShellServices } from '../../lib/shell/shell-services';
import { pluginName } from '../../plugin-action';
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
  /** The under-a-title variant: a caption under another title (a run card, a decision card, a sub-agent's chat). */
  | { variant: 'under'; onRemove?: never }
  /** The card variant: the name on its own line, the source and the version under it. */
  | { variant: 'card'; onRemove?: never }
  /** The chip variant: a chosen record that can be removed; the source goes to the hint. */
  | { variant: 'chip'; onRemove: () => void };

export type RecordLabelProps = RecordLabelSource &
  RecordLabelVariant & {
    /** The record page the name links to; no link without it, and none on an unavailable record. */
    href?: string;
    /** "version {N}" — only where the number explains the behaviour (a run card, a sub-agent's chat). */
    showVersion?: boolean;
    /** `false` — the source is plain from the place ("Mine" in the library, the header of one's own editor). */
    showSource?: boolean;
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
    return <RecordChip data={data} onRemove={props.onRemove} />;

  const showSource = props.showSource ?? true;
  const source = showSource ? sourceOf(t, data) : null;
  const showVersion = props.showVersion === true;
  const spoken = (
    <span className="sr-only">{spokenRest(t, data, showVersion)}</span>
  );
  const href = data.unavailable ? undefined : props.href;

  if (props.variant === 'card')
    return (
      <span className="flex min-w-0 flex-col gap-0.5">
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
            {source !== null && showVersion && ' '}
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
    <AppLink
      href={href}
      title={name}
      className={cn(
        className,
        'min-w-0 truncate rounded-sm underline-offset-2 hover:underline',
      )}
    >
      {name}
    </AppLink>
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
}: {
  data: LabelData;
  onRemove: () => void;
}) {
  const t = useTranslations('library');
  const hint = sourceOf(t, data);
  return (
    <Chip
      icon={RECORD_KIND_ICON[data.kind]}
      name={data.name}
      detail={data.plugin ?? undefined}
      title={hint === null ? data.name : `${data.name} · ${hint.text}`}
      onRemove={onRemove}
    />
  );
}

/**
 * A plugin names who leads it, one shipped with the platform has the "built-in" badge, a plugin's record its plugin,
 * one's own record "yours", a colleague's record opened to the viewer "Open to you · by {name}", a record that
 * came with the platform the "built-in" badge, another record without an owner the "system" one; `null` — a chip whose row is not read yet.
 */
function sourceOf(t: LibraryTranslator, data: LabelData): Source | null {
  const word = (text: string): Source => ({ text, badge: false });
  if (data.kind === 'plugin') {
    if (data.builtin) return { text: t('label.builtin'), badge: true };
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
  const { common } = useMessages();
  const locale = LanguageSchema.parse(useLocale());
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
      plugin: plugin && pluginName(common.builtinNames, plugin),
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
    plugin: plugin && pluginName(common.builtinNames, plugin),
    shared: sharedOf(live, locale),
  };
}

/** DA-15 from the live row: only a record the viewer's library holds is opened to them. */
function sharedOf(
  live: RecordSummary | null | undefined,
  locale: Language,
): LabelData['shared'] {
  const shared = live == null ? null : sharedWithViewer(live);
  if (shared === null) return null;
  return {
    role: shared.role === null ? null : builtinRoleName(shared.role, locale),
  };
}
