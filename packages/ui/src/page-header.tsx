'use client';

import { ChevronRightIcon } from 'lucide-react';
import {
  createContext,
  Fragment,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

import { useAppPlatform } from './app-platform';
import { pageTitle } from './page-title';
import { ShellLink } from './shell-link';
import { Skeleton } from './skeleton';
import { useDocumentTitle } from './use-document-title';
import { cn } from './utils';

const PAGE_HEADER_SLOT_ID = 'page-header-slot';

type SlotHolder = {
  slot: HTMLElement | null;
  attach: (element: HTMLElement | null) => void;
};

/*
 * The slot is rendered by the shell header and the screen by the main view, often in one commit, so the
 * screen cannot find the slot while it renders: the slot reports its element to the shell's layout when React
 * attaches it, and the screen's header renders again with it.
 */
const PageHeaderSlotContext = createContext<SlotHolder | null>(null);

/** The shell's layout: holds the header slot's element for the screens below it. */
export function PageHeaderSlotProvider({ children }: { children: ReactNode }) {
  const [slot, attach] = useState<HTMLElement | null>(null);
  const holder = useMemo(() => ({ slot, attach }), [slot]);
  return (
    <PageHeaderSlotContext.Provider value={holder}>
      {children}
    </PageHeaderSlotContext.Provider>
  );
}

/**
 * HD-03 on a panel or library route: an empty container the screen fills through `PageHeader`. It has no box
 * of its own (`contents`): the title and the actions are items of the shell header, so below 768 px the actions
 * take a line of their own under the title instead of pushing each other off the screen.
 */
export function PageHeaderSlot() {
  const attach = useContext(PageHeaderSlotContext)?.attach;
  return <div id={PAGE_HEADER_SLOT_ID} ref={attach} className="contents" />;
}

/** Whether the page's title stands on the window's tab, not in the header: what replaces it is drawn in the page. */
export function useTitleOnTab(): boolean {
  const slot = useContext(PageHeaderSlotContext)?.slot;
  return slot?.closest('[data-title-on-tab]') != null;
}

type PageHeaderProps = {
  /** The page's title: a section's title on a list, the record's name on a record page. */
  title: string;
  /** The record is still read: `title` is its section's, and a skeleton stands in the `h1`'s place. */
  loading?: boolean;
  /** The pages above this one, outermost first, each linked before the title. */
  parents?: readonly { title: string; href: string }[];
  /** The area the page belongs to, named in the tab after the parent (the panel's "Admin panel"). */
  area?: string;
  /** Stands in the `h1`'s place while given: the tracker task's rename field (task-tracker KD-6). */
  titleField?: ReactNode;
  /** A state badge after the title. */
  badge?: ReactNode;
  /** The screen's actions, at the right end of the header. */
  children?: ReactNode;
  /** The actions are small enough to stay on the title's line below 768 px too. */
  oneLine?: boolean;
};

/**
 * The screen's header, drawn into the shell header's slot so that its buttons and dialogs stay in the screen's
 * state. The `h1` is the shell's `page-title` focus target. The screen also names the window's tab and titles the page:
 * "{title} — {parents, nearest first} — {area} — Overture OS", leaving out the parts it has not.
 * Where the title stands on the window's tab, its line is left to screen readers.
 */
export function PageHeader({
  title,
  loading = false,
  parents = [],
  area,
  titleField,
  badge,
  children,
  oneLine = false,
}: PageHeaderProps) {
  const slot = useContext(PageHeaderSlotContext)?.slot ?? null;
  const tabParts = [
    title,
    ...parents.map((parent) => parent.title).reverse(),
    area,
  ].filter((part): part is string => part !== undefined);
  useDocumentTitle(pageTitle(...tabParts));
  const { useScreenTitle } = useAppPlatform();
  useScreenTitle(loading ? undefined : title);
  if (slot === null) return null;

  return createPortal(
    <>
      <div className="flex min-w-24 flex-1 items-center gap-2 in-data-title-on-tab:sr-only">
        {parents.map((parent) => (
          <Fragment key={parent.href}>
            {/* Below 768 px the title needs the line: the parents stay one tap away in the sidebar. */}
            <ShellLink
              href={parent.href}
              className="hidden min-w-14 shrink truncate rounded-sm px-1 text-ui text-muted-foreground hover:text-foreground md:inline touch:py-3"
            >
              {parent.title}
            </ShellLink>
            <ChevronRightIcon
              aria-hidden
              className="hidden size-3.5 shrink-0 text-muted-foreground md:block"
            />
          </Fragment>
        ))}
        {loading ? (
          <Skeleton className="h-4 w-40" />
        ) : (
          (titleField ?? (
            <h1
              tabIndex={-1}
              data-shell-focus="page-title"
              title={title}
              className="min-w-16 shrink truncate px-1 text-ui font-medium outline-none"
            >
              {title}
            </h1>
          ))
        )}
        {badge}
      </div>
      {children !== undefined && (
        // From 768 px the actions share the chrome row's one line with the title; when the page column is too narrow
        // for both (the sidebar open), they shrink — a control that can narrows — instead of covering the title or
        // running past the edge.
        <div
          className={cn(
            'flex min-w-0 items-center gap-2 md:ps-2',
            !oneLine &&
              'max-md:order-last max-md:basis-full max-md:flex-wrap max-md:pb-2',
          )}
        >
          {children}
        </div>
      )}
    </>,
    slot,
  );
}
