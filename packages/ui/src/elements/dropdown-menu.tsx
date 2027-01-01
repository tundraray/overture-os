'use client';

import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { CheckIcon, ChevronRightIcon, SearchIcon } from 'lucide-react';

import { cn } from '../lib';

import {
  SHEET_BACKDROP,
  SHEET_POPUP,
  SHEET_POSITIONER,
  SheetHandle,
} from './bottom-sheet';

export const MENU_ROW = 'touch:min-h-10';

function DropdownMenu({ ...props }: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

function DropdownMenuTrigger({ ...props }: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

type MenuPopupProps = MenuPrimitive.Popup.Props &
  Pick<
    MenuPrimitive.Positioner.Props,
    'align' | 'side' | 'sideOffset' | 'anchor'
  >;

const POSITIONER = cn('isolate z-50', SHEET_POSITIONER);

const POPUP = cn(
  'z-50 max-h-(--available-height) w-(--anchor-width) min-w-28 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md duration-(--duration-fast) ease-out data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:overflow-hidden data-closed:fade-out-0 data-closed:zoom-out-95',
  SHEET_POPUP,
  'max-md:p-2',
);

/**
 * One row of a menu: Caption 12 px with 5 px above and below; in the sheet under a finger 14 px and 8 px. Exported for a
 * menu that builds its own row on the menu primitives (the model picker's radio row with its mark on the left).
 */
export const DROPDOWN_MENU_ROW =
  "relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-ui select-none focus-inset data-highlighted:bg-state-hover data-highlighted:text-foreground active:bg-state-active data-disabled:pointer-events-none data-disabled:opacity-50 touch:py-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

function DropdownMenuContent({
  align = 'start',
  side = 'bottom',
  sideOffset = 4,
  anchor,
  className,
  children,
  ...props
}: MenuPopupProps) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Backdrop className={SHEET_BACKDROP} />
      <MenuPrimitive.Positioner
        className={POSITIONER}
        align={align}
        side={side}
        sideOffset={sideOffset}
        anchor={anchor}
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          className={cn(POPUP, className)}
          {...props}
        >
          <SheetHandle />
          {children}
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

function DropdownMenuGroup({ ...props }: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}

function DropdownMenuLabel({
  className,
  ...props
}: MenuPrimitive.GroupLabel.Props) {
  return (
    <MenuPrimitive.GroupLabel
      data-slot="dropdown-menu-label"
      className={cn(
        'px-2 py-[0.3125rem] text-caption font-medium text-muted-foreground touch:py-1.5',
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuItem({
  className,
  variant = 'default',
  ...props
}: MenuPrimitive.Item.Props & {
  variant?: 'default' | 'destructive';
}) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-variant={variant}
      className={cn(
        DROPDOWN_MENU_ROW,
        'data-[variant=destructive]:text-destructive data-[variant=destructive]:data-highlighted:text-destructive',
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuSub({ ...props }: MenuPrimitive.SubmenuRoot.Props) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />;
}

function DropdownMenuSubTrigger({
  className,
  children,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="dropdown-menu-sub-trigger"
      className={cn(
        DROPDOWN_MENU_ROW,
        'data-popup-open:bg-state-active data-popup-open:text-foreground',
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto" />
    </MenuPrimitive.SubmenuTrigger>
  );
}

/** A submenu has no backdrop of its own: the root menu's already covers the page. */
function DropdownMenuSubContent({
  align = 'start',
  side = 'right',
  className,
  children,
  ...props
}: Omit<MenuPopupProps, 'anchor' | 'sideOffset'>) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        className={POSITIONER}
        align={align}
        alignOffset={-5}
        side={side}
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-sub-content"
          className={cn(POPUP, 'w-auto', className)}
          {...props}
        >
          <SheetHandle />
          {children}
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

function DropdownMenuRadioGroup({ ...props }: MenuPrimitive.RadioGroup.Props) {
  return (
    <MenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  );
}

function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: MenuPrimitive.RadioItem.Props) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(DROPDOWN_MENU_ROW, 'pr-8', className)}
      {...props}
    >
      <span
        className="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <MenuPrimitive.RadioItemIndicator>
          <CheckIcon />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  );
}

/** A setting switched in the menu, which stays open. */
function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: MenuPrimitive.CheckboxItem.Props) {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(DROPDOWN_MENU_ROW, 'pl-8', className)}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex items-center justify-center">
        <MenuPrimitive.CheckboxItemIndicator>
          <CheckIcon />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  );
}

function DropdownMenuSeparator({
  className,
  ...props
}: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn('-mx-1 my-1 h-px bg-muted', className)}
      {...props}
    />
  );
}

/** Makes the menu or submenu directly inside it searchable: a search field above the rows, the rows in a list. */
const DropdownMenuSearchable = MenuPrimitive.FilterProvider;

/** The search field on top of a menu: it stays put while the rows scroll. */
function DropdownMenuSearchInput({ label }: { label: string }) {
  return (
    <div className="sticky -top-1 z-10 -mx-1 -mt-1 mb-1 flex h-9 items-center gap-2 border-b border-border bg-inherit px-3 max-md:-top-2 max-md:-mx-2">
      <SearchIcon
        aria-hidden
        className="size-4 shrink-0 text-subtle-foreground"
      />
      <MenuPrimitive.Input
        placeholder={label}
        aria-label={label}
        className="h-full min-w-0 flex-1 bg-transparent text-ui text-foreground outline-hidden placeholder:text-muted-foreground"
      />
    </div>
  );
}

/** The rows of a searchable menu. */
const DropdownMenuList = MenuPrimitive.List;

/** «Nothing found» of a searchable menu: it shows only while no row matches. */
function DropdownMenuEmpty(
  props: Omit<MenuPrimitive.Empty.Props, 'className'>,
) {
  return (
    <MenuPrimitive.Empty
      className="flex h-8 items-center justify-center text-caption text-muted-foreground empty:hidden"
      {...props}
    />
  );
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuCheckboxItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuSearchable,
  DropdownMenuSearchInput,
  DropdownMenuList,
  DropdownMenuEmpty,
};
