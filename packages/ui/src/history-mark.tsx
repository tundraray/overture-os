'use client';

import {
  ArchiveXIcon,
  FoldVerticalIcon,
  HistoryIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import { formatListTime } from './formats';
import { StatusGlyph } from './status-glyph';

export type MarkEvent = 'continued' | 'compacted' | 'compaction_failed';

/** The line of a compaction that is going on. */
export const COMPACTING_ICON = FoldVerticalIcon;

const MARK_ICON: Record<MarkEvent, LucideIcon> = {
  continued: HistoryIcon,
  compacted: FoldVerticalIcon,
  compaction_failed: ArchiveXIcon,
};

/** `cli` — the name of the CLI that keeps its context itself; null — a model's conversation. */
export function HistoryMark({
  event,
  at,
  cli,
}: {
  event: MarkEvent;
  at: string;
  cli: string | null;
}) {
  const t = useTranslations('agents');

  const text =
    cli === null || event === 'continued'
      ? t(`event.${event}`)
      : t(`cli.${event}`, { cli });

  return <MarkLine Icon={MARK_ICON[event]} text={text} at={at} />;
}

/** A line that marks a moment, not a status: a static muted icon, the text and the time. */
export function MarkLine({
  Icon,
  text,
  at,
}: {
  Icon: LucideIcon;
  text: ReactNode;
  /** `null` — it is still going on. */
  at: string | null;
}) {
  const format = useFormatter();
  return (
    <p
      data-slot="agent-status-event"
      className="text-muted-foreground flex h-5 min-w-0 items-center gap-1 text-caption"
    >
      <span className="inline-flex size-4 shrink-0 items-center justify-center">
        <StatusGlyph Icon={Icon} spinning={false} />
      </span>
      <span className="min-w-0 truncate">{text}</span>
      {at !== null && (
        <>
          <span aria-hidden className="shrink-0">
            ·
          </span>
          <time dateTime={at} className="shrink-0 tabular-nums">
            {formatListTime(format, at)}
          </time>
        </>
      )}
    </p>
  );
}

export function useCompactCommand() {
  const t = useTranslations('chat.composer.commands');
  return {
    key: 'compact',
    icon: FoldVerticalIcon,
    name: t('compact'),
    hint: t('compactHint'),
  };
}
