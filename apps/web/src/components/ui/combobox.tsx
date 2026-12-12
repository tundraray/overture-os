'use client';

import type { ReactNode, Ref } from 'react';
import { Combobox as ComboboxPrimitive } from '@base-ui/react/combobox';
import { CheckIcon, ChevronDownIcon, SearchIcon } from 'lucide-react';
import {
  SHEET_BACKDROP,
  SHEET_POPUP,
  SHEET_POSITIONER,
  SheetHandle,
} from '@/components/ui/bottom-sheet';
import { SELECT_TRIGGER } from '@/components/ui/select';
import { cn } from '@/lib/utils';

export const Combobox = ComboboxPrimitive.Root;
export const ComboboxInput = ComboboxPrimitive.Input;
export const ComboboxList = ComboboxPrimitive.List;
export const ComboboxGroup = ComboboxPrimitive.Group;
export const ComboboxGroupLabel = ComboboxPrimitive.GroupLabel;
export const ComboboxSeparator = ComboboxPrimitive.Separator;

/** The slot of a row's mark (the check, or a saving spinner) on its left. */
export const ROW_MARK =
  'pointer-events-none absolute left-2 flex items-center justify-center';

/** The closed field of a list with a search: it looks like the form's `Select` (model-list.md, «В поле формы»). */
export function ComboboxTrigger({
  className,
  children,
  ...props
}: ComboboxPrimitive.Trigger.Props) {
  return (
    <ComboboxPrimitive.Trigger
      className={cn(SELECT_TRIGGER, 'h-9 w-full', className)}
      {...props}
    >
      {children}
      <ChevronDownIcon
        aria-hidden
        className="pointer-events-none size-4 text-muted-foreground"
      />
    </ComboboxPrimitive.Trigger>
  );
}

/** The search field on top of a long list (model-list.md, item 1): it stays put while the rows scroll. */
export function ComboboxSearchInput({
  label,
  inputRef,
}: {
  label: string;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-2">
      <SearchIcon
        aria-hidden
        className="size-4 shrink-0 text-subtle-foreground"
      />
      <ComboboxPrimitive.Input
        ref={inputRef}
        placeholder={label}
        aria-label={label}
        className="h-full min-w-0 flex-1 bg-transparent text-ui text-foreground outline-hidden placeholder:text-muted-foreground"
      />
    </div>
  );
}

/**
 * The long list opened under its field: the search on top, the rows, and what shows when nothing is found; on a narrow
 * screen it is a bottom sheet, like `SelectContent`.
 */
export function ComboboxSearchPopup({
  searchLabel,
  empty,
  className,
  children,
}: {
  searchLabel: string;
  empty: ReactNode;
  className?: string;
  children: ComboboxPrimitive.List.Props['children'];
}) {
  return (
    <ComboboxPrimitive.Portal>
      <ComboboxPrimitive.Backdrop className={SHEET_BACKDROP} />
      <ComboboxPrimitive.Positioner
        sideOffset={4}
        align="start"
        className={cn('isolate z-50', SHEET_POSITIONER)}
      >
        <ComboboxPrimitive.Popup
          className={cn(
            'flex max-h-[min(var(--available-height),22.5rem)] w-(--anchor-width) flex-col overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md',
            SHEET_POPUP,
            className,
          )}
        >
          <SheetHandle />
          <ComboboxSearchInput label={searchLabel} />
          <ComboboxPrimitive.List className="min-h-0 flex-1 overflow-y-auto p-1 empty:hidden">
            {children}
          </ComboboxPrimitive.List>
          {empty}
        </ComboboxPrimitive.Popup>
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

/** «Nothing found» under a long list's search. */
export const SEARCH_EMPTY =
  'flex h-8 items-center justify-center text-caption text-muted-foreground';

/** «Nothing found» of a long list the combobox filters itself: it shows only while no row matches. */
export function ComboboxSearchEmpty({ children }: { children: ReactNode }) {
  return (
    <ComboboxPrimitive.Empty className={cn(SEARCH_EMPTY, 'empty:hidden')}>
      {children}
    </ComboboxPrimitive.Empty>
  );
}

/**
 * A row of a long list: 32 px, 40 px in the sheet (model-list.md, item 3), the check on the left; `mark` replaces the
 * check (a saving spinner).
 */
export function ComboboxSearchItem({
  mark,
  children,
  ...props
}: Omit<ComboboxPrimitive.Item.Props, 'className'> & { mark?: ReactNode }) {
  return (
    <ComboboxPrimitive.Item
      className="relative flex h-8 cursor-default items-center gap-2 rounded-md pr-2 pl-7 text-ui text-foreground outline-hidden select-none data-disabled:text-muted-foreground data-highlighted:bg-state-active max-md:h-10"
      {...props}
    >
      <span className={ROW_MARK}>
        {mark ?? (
          <ComboboxPrimitive.ItemIndicator>
            <CheckIcon className="size-3.5" />
          </ComboboxPrimitive.ItemIndicator>
        )}
      </span>
      {children}
    </ComboboxPrimitive.Item>
  );
}

/** The list a typed field opens under itself: what shows when nothing matches, then the options. */
export function ComboboxDropdown({
  empty,
  children,
}: {
  empty: ReactNode;
  children: ComboboxPrimitive.List.Props['children'];
}) {
  return (
    <ComboboxPrimitive.Portal>
      <ComboboxPrimitive.Positioner sideOffset={4} className="isolate z-50">
        <ComboboxPrimitive.Popup className="max-h-[min(var(--available-height),16rem)] w-(--anchor-width) overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10">
          <ComboboxPrimitive.Empty className="px-2 py-1.5 text-caption text-muted-foreground empty:hidden">
            {empty}
          </ComboboxPrimitive.Empty>
          <ComboboxPrimitive.List>{children}</ComboboxPrimitive.List>
        </ComboboxPrimitive.Popup>
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

/** An option of a typed field's list, with the check on the right once it is chosen. */
export function ComboboxOption({
  children,
  ...props
}: Omit<ComboboxPrimitive.Item.Props, 'className'>) {
  return (
    <ComboboxPrimitive.Item
      className="flex cursor-default items-center gap-2 rounded-md px-2 py-1 text-ui outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:text-muted-foreground touch:min-h-10"
      {...props}
    >
      {children}
      <ComboboxPrimitive.ItemIndicator>
        <CheckIcon className="size-4" aria-hidden />
      </ComboboxPrimitive.ItemIndicator>
    </ComboboxPrimitive.Item>
  );
}
