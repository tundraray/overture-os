'use client';

import type { ReactNode } from 'react';
import type { RecordSummary } from '@overture-os/contracts';
import { Skeleton } from '@/components/ui/skeleton';
import { recordPath } from '@/lib/shell-route';
import { cn } from '@/lib/utils';
import { KindLine, useOpenFromRow } from './library-row';
import { RECORD_KIND_ICON, RecordLabel } from './record-label';

const CARD_CLASS =
  'border-border bg-card flex min-w-0 flex-col gap-1 rounded-lg border px-4 py-3';

/** The list the cards of a group stand in: as many columns of at least 18rem as the container holds. */
export function CardGrid({ children }: { children: ReactNode }) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] gap-3">
      {children}
    </ul>
  );
}

/**
 * The card of a record: kind icon, label, description and the menu; `children` is what its kind adds below. A click
 * on the card outside its controls opens the record. Text written by other users is rendered as text only.
 */
export function RecordCard({
  record,
  showSource,
  menu,
  children,
}: {
  record: RecordSummary;
  showSource: boolean;
  menu: ReactNode;
  children: ReactNode;
}) {
  const href = recordPath(record.id);
  const openFromCard = useOpenFromRow(href);
  const KindIcon = RECORD_KIND_ICON[record.kind];
  return (
    <li
      onClick={openFromCard}
      className={cn(CARD_CLASS, 'hover:bg-state-hover cursor-pointer')}
    >
      <div className="flex items-start gap-2">
        <KindIcon
          aria-hidden
          className="text-muted-foreground mt-0.5 size-4 shrink-0"
        />
        <div className="min-w-0 flex-1">
          <RecordLabel
            variant="card"
            summary={record}
            href={href}
            showSource={showSource}
            showVersion={record.kind === 'plugin'}
          />
        </div>
        {/* The button is taller than the name's line and does not push the text below it. */}
        <div className="-my-1 shrink-0">{menu}</div>
      </div>
      <KindLine record={record} />
      {children}
    </li>
  );
}

/** The place of a card while the list loads. */
export function RecordCardSkeleton() {
  return (
    <li className={cn(CARD_CLASS, 'gap-2')}>
      <Skeleton className="h-4 w-2/5" />
      <Skeleton className="h-3 w-4/5" />
      <Skeleton className="h-3 w-3/5" />
    </li>
  );
}
