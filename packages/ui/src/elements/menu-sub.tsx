'use client';

import { ArrowLeftIcon } from 'lucide-react';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import {
  DropdownMenuEmpty,
  DropdownMenuList,
  DropdownMenuSearchable,
  DropdownMenuSearchInput,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from './dropdown-menu';

/** Up to this many rows a menu is read by eye; from the next one it has a search. */
export const SHORT_MENU_MAX = 8;

/** On a narrow screen a submenu takes its menu's place: the menu's own sheet hides while one is open. */
export const MENU_WITH_SUBS = 'max-md:has-data-popup-open:invisible';

/**
 * A row of a menu that opens a submenu beside it. Below 768 px the submenu is a sheet in the menu's place, with a row
 * on top that leads back.
 */
export function MenuSub({
  title,
  label,
  trigger,
  searchLabel,
  children,
  ...content
}: {
  title: string;
  /** The row's accessible name when it says more than its text. */
  label?: string;
  trigger: ReactNode;
  /** Gives the submenu a search over its rows; without it there is none. */
  searchLabel?: string;
} & ComponentProps<typeof DropdownMenuSubContent>) {
  const t = useTranslations('common.menu');
  const [open, setOpen] = useState(false);

  const sub = (
    <DropdownMenuSub open={open} onOpenChange={setOpen}>
      <DropdownMenuSubTrigger aria-label={label}>
        {trigger}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label={title} {...content}>
        <div className="hidden h-10 items-center gap-1 px-1 text-ui text-foreground max-md:flex">
          <button
            type="button"
            aria-label={t('back')}
            className="flex size-8 items-center justify-center rounded-md hover:bg-state-hover focus-inset"
            onClick={() => setOpen(false)}
          >
            <ArrowLeftIcon aria-hidden className="size-4" />
          </button>
          <span className="min-w-0 truncate font-medium">{title}</span>
        </div>
        {searchLabel === undefined ? (
          children
        ) : (
          <>
            <DropdownMenuSearchInput label={searchLabel} />
            <DropdownMenuEmpty>{t('nothing')}</DropdownMenuEmpty>
            <DropdownMenuList>{children}</DropdownMenuList>
          </>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );

  return searchLabel === undefined ? (
    sub
  ) : (
    <DropdownMenuSearchable autoHighlight>{sub}</DropdownMenuSearchable>
  );
}
