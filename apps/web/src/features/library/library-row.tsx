'use client';

import { type MouseEvent, type Ref } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LoaderCircle, MoreHorizontalIcon } from 'lucide-react';
import type { RecordSummary } from '@overture-os/contracts';
import { Button } from '@/components/ui/button';
import { DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

/**
 * The background of a record's card or row opens the page for a mouse or a touch; the keyboard has the name's link.
 * Menus and dialogs are portalled: their clicks reach this handler through React but not its DOM.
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

/** A row of the list card: 12 px above and below, rows split by `--border`. */
export const ROW_CLASS =
  'border-border -mx-4 flex cursor-pointer items-start gap-2 border-b px-4 py-3 last:border-b-0 hover:bg-state-hover';

/** The description; the icon beside the name shows the kind, which only a screen reader hears in words. */
export function KindLine({ record }: { record: RecordSummary }) {
  const t = useTranslations('library');
  return (
    <p className="text-foreground line-clamp-3 text-ui break-words">
      <span className="sr-only">{t('kind', { kind: record.kind })} · </span>
      {record.description}
    </p>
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
