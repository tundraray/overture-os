'use client';

import {
  LoaderCircle,
  MoreHorizontalIcon,
  type LucideIcon,
} from 'lucide-react';
import type { MouseEvent, ReactNode, Ref } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { LanguageSchema, type RecordSummary } from '@overture-os/contracts';

import { useAppPlatform } from '../../app-platform';
import { builtinDescription } from '../../builtin-name';
import { Button } from '../../button';
import { RECORD_KIND_ICON } from '../../composer-records';
import { DropdownMenuTrigger } from '../../dropdown-menu';
import { Skeleton } from '../../skeleton';
import { cn } from '../../utils';

import { RecordLabel } from './record-label';

const CARD_CLASS =
  'border-border bg-card flex min-w-0 flex-col gap-1 rounded-lg border px-4 py-3';

/** The list the cards of a group stand in: up to three columns of at least 14rem, as many as the container holds. */
export function CardGrid({ children }: { children: ReactNode }) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(14rem,calc((100%-1.5rem)/3-1px))),1fr))] gap-3">
      {children}
    </ul>
  );
}

/**
 * The background of a card opens the page for a mouse or a touch; the keyboard has the name's link.
 * Menus and dialogs are portalled: their clicks reach this handler through React but not its DOM.
 */
function useOpenFromCard(href: string) {
  const { navigate } = useAppPlatform();

  return (event: MouseEvent<HTMLLIElement>): void => {
    const target = event.target;
    if (!(target instanceof Element) || !event.currentTarget.contains(target)) {
      return;
    }
    if (target.closest('a, button, label, [role="switch"]') !== null) return;

    navigate(href);
  };
}

/**
 * A card of the grid: kind icon, name block and the menu, then `children`; `top` stands above them from edge to edge. A
 * click on the card outside its controls opens the page.
 */
export function GridCard({
  Icon,
  href,
  name,
  menu,
  top,
  children,
}: {
  Icon: LucideIcon;
  /** The page the card opens. */
  href: string;
  name: ReactNode;
  menu: ReactNode;
  top?: ReactNode;
  children: ReactNode;
}) {
  const openFromCard = useOpenFromCard(href);
  return (
    <li
      onClick={openFromCard}
      className={cn(
        CARD_CLASS,
        'hover:bg-state-hover cursor-pointer overflow-hidden',
      )}
    >
      {top}
      <div className="flex items-start gap-2">
        <Icon
          aria-hidden
          className="text-muted-foreground mt-0.5 size-4 shrink-0"
        />
        <div className="min-w-0 flex-1">{name}</div>
        {/* The button is taller than the name's line and does not push the text below it. */}
        <div className="-my-1 shrink-0">{menu}</div>
      </div>
      {children}
    </li>
  );
}

/** The card of a record: its label, description and menu. Text written by other users is rendered as text only. */
export function RecordCard({
  record,
  href,
  showSource,
  menu,
  children,
}: {
  record: RecordSummary;
  href: string;
  showSource: boolean;
  menu: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations('library');
  const locale = LanguageSchema.parse(useLocale());
  return (
    <GridCard
      Icon={RECORD_KIND_ICON[record.kind]}
      href={href}
      name={
        <RecordLabel
          variant="card"
          summary={record}
          href={href}
          showSource={showSource}
          // A plugin shipped with the platform has no versions for its user.
          showVersion={record.kind === 'plugin' && record.builtinKey === null}
        />
      }
      menu={menu}
    >
      {/* The icon shows the kind; only a screen reader hears it in words. */}
      <p className="text-foreground line-clamp-3 text-ui break-words">
        <span className="sr-only">{t('kind', { kind: record.kind })} · </span>
        {builtinDescription(record, locale)}
      </p>
      {children}
    </GridCard>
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
