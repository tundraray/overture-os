'use client';

import type { MouseEvent, ReactNode, Ref } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LoaderCircle, MoreHorizontalIcon } from 'lucide-react';
import type { RecordSummary } from '@overture-os/contracts';
import { Button } from '@/components/ui/button';
import { DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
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
 * The background of a card opens the page for a mouse or a touch; the keyboard has the name's link.
 * Menus and dialogs are portalled: their clicks reach this handler through React but not its DOM.
 */
function useOpenFromCard(href: string) {
  const router = useRouter();
  return (event: MouseEvent<HTMLLIElement>): void => {
    const target = event.target;
    if (!(target instanceof Element) || !event.currentTarget.contains(target))
      return;
    if (target.closest('a, button, label, [role="switch"]') !== null) return;
    router.push(href);
  };
}

/**
 * The card of a record: kind icon, label, description and the menu; `children` is what its kind adds below. A click
 * on the card outside its controls opens the record. Text written by other users is rendered as text only.
 */
export function RecordCard({
  record,
  href,
  showSource,
  menu,
  children,
}: {
  record: RecordSummary;
  /** The page the card opens. */
  href: string;
  showSource: boolean;
  menu: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations('library');
  const openFromCard = useOpenFromCard(href);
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
      {/* The icon shows the kind; only a screen reader hears it in words. */}
      <p className="text-foreground line-clamp-3 text-ui break-words">
        <span className="sr-only">{t('kind', { kind: record.kind })} · </span>
        {record.description}
      </p>
      {children}
    </li>
  );
}

/** The «⋯» button of a record's menu, on its card and on an app's page. */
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
