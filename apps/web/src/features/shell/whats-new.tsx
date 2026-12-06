'use client';

import { useMemo, useRef, useState } from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { ArrowRightIcon, GiftIcon, XIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { ShellLink } from '@/components/shell-link';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent } from '@/components/ui/popover';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { authApi } from '@/features/auth/auth-api';
import { formatDay } from '@/i18n/formats';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { useShellServices } from '@/lib/shell/shell-services';
import {
  NEWS_ENTRIES,
  recentEntries,
  unseenEntries,
  type NewsEntry,
} from './whats-new-entries';

/** Hover shows the name after 300 ms, as on every rail button (design system, rail-button). */
const TOOLTIP_DELAY_MS = 300;

/** The entries the employee has not seen (KD-4); none until the employee is read. */
function useUnseenEntries(): NewsEntry[] {
  const user = useStore(useShellServices().currentUser, (state) => state.user);
  return useMemo(
    () => (user === null ? [] : unseenEntries(NEWS_ENTRIES, user)),
    [user],
  );
}

/** Whether the dot burns on "What's new" and on "Menu" below 768 px (AC-25.2). */
export function useHasNews(): boolean {
  return useUnseenEntries().length > 0;
}

/** The dot of rail-button «Точка: есть новое»: 8 px `--primary`, cut out of the button by a ring of the frame tone. */
export function NewsDot() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute -top-0.5 -right-0.5 rounded-full bg-frame p-[1.5px]"
    >
      <span className="block size-2 rounded-full bg-primary" />
    </span>
  );
}

/**
 * WN-01 and WN-02: the rail button with the dot while an entry is unseen, and the window of the last twenty entries.
 * Opening it marks the newest entry seen in the store at once and saves it once; the window keeps "New" on the entries
 * unseen at the opening until it closes (KD-3, D-21). A failed save is logged, the dot stays out in this tab (DC-1).
 */
export function WhatsNewButton({
  triggerClassName,
  onPick,
}: {
  /** The rail button's look, owned by the rail. */
  triggerClassName: string;
  /** A "Try it" in the drawer closes the drawer with the window. */
  onPick: (() => void) | undefined;
}) {
  const t = useTranslations('shell.whatsNew');
  const { currentUser } = useShellServices();
  const unseen = useUnseenEntries();
  const [open, setOpen] = useState(false);
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());

  const openWindow = (): void => {
    setMarked(new Set(unseen.map((entry) => entry.id)));
    setOpen(true);
    const newest = recentEntries(NEWS_ENTRIES)[0];
    if (unseen.length === 0 || newest === undefined) return;
    currentUser.setNewsSeen(newest.id);
    authApi.saveNewsSeen(newest.id).then(
      () => logger.info('whats new: seen saved', { newsSeenId: newest.id }),
      (error: unknown) =>
        logger.error('whats new: seen save failed', {
          newsSeenId: newest.id,
          ...describeApiError(error),
        }),
    );
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) openWindow();
        else setOpen(false);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          delay={TOOLTIP_DELAY_MS}
          render={
            <PopoverPrimitive.Trigger
              aria-label={unseen.length > 0 ? t('buttonWithNews') : t('title')}
              className={triggerClassName}
            />
          }
        >
          <GiftIcon aria-hidden />
          {unseen.length > 0 && <NewsDot />}
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>
          {t('title')}
        </TooltipContent>
      </Tooltip>
      <NewsWindow
        marked={marked}
        onTry={() => {
          setOpen(false);
          onPick?.();
        }}
      />
    </Popover>
  );
}

/** WN-02: the popover right of the rail, its bottom on the button's; below 768 px the bottom sheet. */
function NewsWindow({
  marked,
  onTry,
}: {
  marked: ReadonlySet<string>;
  onTry: () => void;
}) {
  const t = useTranslations('shell.whatsNew');
  const tCommon = useTranslations('common');
  const titleRef = useRef<HTMLHeadingElement>(null);
  const entries = recentEntries(NEWS_ENTRIES);

  return (
    <PopoverContent
      side="right"
      align="end"
      sideOffset={12}
      initialFocus={titleRef}
      className="max-h-[min(40rem,calc(100dvh-6rem))] w-100 gap-0 p-0 md:overflow-hidden"
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b px-4 max-md:h-auto max-md:border-none max-md:pb-2">
        <PopoverPrimitive.Title
          ref={titleRef}
          tabIndex={-1}
          className="text-base font-semibold outline-none"
        >
          {t('title')}
        </PopoverPrimitive.Title>
        <PopoverPrimitive.Close
          render={<Button variant="ghost" size="icon-sm" />}
          className="max-md:hidden"
          aria-label={tCommon('close')}
        >
          <XIcon aria-hidden />
        </PopoverPrimitive.Close>
      </div>
      {entries.length === 0 ? (
        <p className="p-6 text-center text-sm leading-5.25 text-muted-foreground">
          {t('empty')}
        </p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y overflow-y-auto md:mx-0">
          {entries.map((entry) => (
            <li key={entry.id} className="px-4 py-3">
              <NewsItem
                entry={entry}
                unseen={marked.has(entry.id)}
                onTry={onTry}
              />
            </li>
          ))}
        </ul>
      )}
    </PopoverContent>
  );
}

/** WN-03: the date line with "New" while unseen at the opening, the title, the text and "Try it" when it leads somewhere. */
function NewsItem({
  entry,
  unseen,
  onTry,
}: {
  entry: NewsEntry;
  unseen: boolean;
  onTry: () => void;
}) {
  const t = useTranslations('shell.whatsNew');
  const format = useFormatter();
  return (
    <article className="flex flex-col">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {unseen && (
          <>
            <span aria-hidden className="size-1.5 rounded-full bg-primary" />
            <span className="text-2xs font-medium tracking-wider text-foreground uppercase">
              {t('new')}
            </span>
            <span aria-hidden>·</span>
          </>
        )}
        <span>{formatDay(format, entry.date)}</span>
      </p>
      <h3 className="mt-1 text-sm font-medium">
        {t(`entries.${entry.key}.title`)}
      </h3>
      <p className="mt-0.5 text-sm leading-5.25 text-muted-foreground">
        {t(`entries.${entry.key}.text`)}
      </p>
      {entry.href !== undefined && (
        <ShellLink
          href={entry.href}
          onClick={onTry}
          className="mt-2 inline-flex w-fit items-center gap-1 rounded-sm text-xs font-medium text-foreground underline underline-offset-2 hover:decoration-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:h-10"
        >
          {t('tryIt')}
          <ArrowRightIcon aria-hidden className="size-3" />
        </ShellLink>
      )}
    </article>
  );
}
