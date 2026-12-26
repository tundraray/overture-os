'use client';

import * as React from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { cn } from '@/lib/utils';
import { XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';

import { useIsMobile } from '@/hooks/use-mobile';
import {
  SIDEBAR_COOKIE_MAX_AGE,
  SIDEBAR_DRAWN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_STATE_COOKIE,
  SIDEBAR_WIDTH_COOKIE,
  clampSidebarWidth,
  sidebarRoom,
} from '@/lib/shell/sidebar-settings';
import { isShortcutBlocked, matchShortcut } from '@/lib/keyboard-shortcuts';
import { logger } from '@/lib/logger';
import { useTranslations } from 'next-intl';

/** SB-15 keyboard steps in px. */
const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;

type SetSidebarOpenOptions = {
  /** `false` changes the state without writing the `sidebar_state` cookie (a temporary collapse). */
  persist?: boolean;
};

type SidebarContextProps = {
  state: 'expanded' | 'collapsed';
  open: boolean;
  setOpen: (
    value: boolean | ((value: boolean) => boolean),
    options?: SetSidebarOpenOptions,
  ) => void;
  openMobile: boolean;
  setOpenMobile: (open: boolean) => void;
  isMobile: boolean;
  toggleSidebar: () => void;
  /** The saved width in px, 240–460. */
  width: number;
  /** Keeps a width the user chose with the handle: state, the `sidebar_width` cookie and a log record. */
  saveWidth: (width: number) => void;
  /** The open workspace's width with its handle line, or null once it closes; the sidebar yields to it (D-18). */
  setWorkspaceWidth: (width: number | null) => void;
  /** The widest sidebar that leaves the feed its 480 px beside a workspace of this width, from the current layout. */
  roomBeside: (workspace: number) => number;
  wrapperRef: React.RefObject<HTMLDivElement | null>;
};

const SidebarContext = React.createContext<SidebarContextProps | null>(null);

function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) {
    throw new Error('useSidebar must be used within a SidebarProvider.');
  }

  return context;
}

/**
 * The shell root. From 768 px it is the window frame (design system, Foundations → «Рамка и карточки»): the frame
 * tone with an 8 px edge on the right and at the bottom; the rail and the chrome row sit on it, the sidebar and
 * the content are cards. Below 768 px there is no frame: the page fills the screen.
 */
function SidebarProvider({
  defaultOpen,
  defaultWidth,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  /** Read by the `(chat)` layout from `sidebar_state`. */
  defaultOpen: boolean;
  /** Read by the `(chat)` layout from `sidebar_width`, already within 240–460. */
  defaultWidth: number;
}) {
  const isMobile = useIsMobile();
  const [openMobile, setOpenMobile] = React.useState(false);
  const [open, _setOpen] = React.useState(defaultOpen);
  const [width, setWidth] = React.useState(defaultWidth);
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  const setOpen = React.useCallback(
    (
      value: boolean | ((value: boolean) => boolean),
      { persist = true }: SetSidebarOpenOptions = {},
    ) => {
      const openState = typeof value === 'function' ? value(open) : value;
      _setOpen(openState);

      // The cookie keeps the user's choice; the server layout reads it for the first frame.
      if (persist) {
        document.cookie = `${SIDEBAR_STATE_COOKIE}=${openState}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
      }
    },
    [open],
  );

  const saveWidth = React.useCallback(
    (next: number) => {
      // The drag wrote the width straight into the root's style; state takes it over from here.
      wrapperRef.current?.style.setProperty('--sidebar-saved', `${next}px`);
      if (next === width) return;
      setWidth(next);
      document.cookie = `${SIDEBAR_WIDTH_COOKIE}=${next}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
      logger.info('shell: sidebar width saved', { from: width, to: next });
    },
    [width],
  );

  const setWorkspaceWidth = React.useCallback((next: number | null) => {
    const wrapper = wrapperRef.current;
    if (wrapper === null) return;
    if (next === null) wrapper.style.removeProperty('--workspace-width');
    else wrapper.style.setProperty('--workspace-width', `${next}px`);
  }, []);

  const roomBeside = React.useCallback((workspace: number): number => {
    const wrapper = wrapperRef.current;
    const measure = (slot: string): number =>
      wrapper?.querySelector(`[data-slot="${slot}"]`)?.getBoundingClientRect()
        .width ?? 0;
    return sidebarRoom({
      sidebar: measure('sidebar-column'),
      main: measure('sidebar-inset'),
      workspace,
    });
  }, []);

  const toggleSidebar = React.useCallback(() => {
    return isMobile ? setOpenMobile((open) => !open) : setOpen((open) => !open);
  }, [isMobile, setOpen, setOpenMobile]);

  // Ctrl/⌘+B toggles the sidebar (the drawer on mobile), except where global shortcuts are blocked or the press has
  // already done something: in a text being edited it is Bold.
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        matchShortcut(event) !== 'toggle-sidebar' ||
        isShortcutBlocked(event)
      ) {
        return;
      }
      event.preventDefault();
      toggleSidebar();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSidebar]);

  const state = open ? 'expanded' : 'collapsed';

  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
      width,
      saveWidth,
      setWorkspaceWidth,
      roomBeside,
      wrapperRef,
    }),
    [
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      toggleSidebar,
      width,
      saveWidth,
      setWorkspaceWidth,
      roomBeside,
    ],
  );

  return (
    <SidebarContext.Provider value={contextValue}>
      <div
        ref={wrapperRef}
        data-slot="sidebar-wrapper"
        style={
          {
            '--sidebar-saved': `${width}px`,
            '--sidebar-width': SIDEBAR_DRAWN_WIDTH,
            ...style,
          } as React.CSSProperties
        }
        className={cn(
          'group/sidebar-wrapper flex h-dvh w-full overflow-hidden md:bg-frame md:pr-(--frame-edge) md:pb-(--frame-edge) data-resizing:cursor-col-resize data-resizing:select-none',
          className,
        )}
        {...props}
      >
        <Drawer.Provider>{children}</Drawer.Provider>
      </div>
    </SidebarContext.Provider>
  );
}

/**
 * The shelves below 768 px (left) and 1024 px (right), KD-8: the popup lies still under the page; the page and a
 * transparent backdrop over its visible strip move aside by the shelf's width and follow a swipe. No scrim, no blur,
 * no shadow (chat-shell UXRD, SB-13, WS-01).
 */
export const SHELF_VIEWPORT = 'fixed inset-0 z-20 flex';
export const SHELF_BACKDROP =
  'fixed inset-0 z-40 shelf-transition data-starting-style:translate-none data-ending-style:translate-none data-swiping:transition-none';
// Base UI writes a drag transform on the popup; the shelf stays put. The visibility transition keeps the popup
// mounted until the page has slid back over it.
export const SHELF_POPUP =
  'flex h-full border-border-seam bg-sidebar outline-none transform-none! transition-[visibility] duration-(--duration-panel) data-ending-style:invisible data-swiping:select-none';

/** SB-13: a drag of the page strip this far, or this fast (px/ms), closes the shelf. */
const STRIP_CLOSE_SHARE = 1 / 3;
const STRIP_CLOSE_SPEED = 0.5;
/** A press that moves less than this is a tap. */
const STRIP_TAP_SLOP = 8;

/**
 * The left shelf's backdrop over the visible page strip (S-1 fallback): Base UI starts a swipe only on the popup, so
 * the drag of the page strip is followed here. The page and the backdrop move with the finger through
 * `--shelf-drag`; a release past a third of the shelf or a fast flick closes it, a shorter one brings the page back;
 * a tap closes it.
 */
function PageStripBackdrop() {
  const { setOpenMobile, wrapperRef } = useSidebar();
  // `shelf`: the shelf's width, which is where the backdrop starts before the drag.
  const drag = React.useRef<{
    x: number;
    dx: number;
    t: number;
    speed: number;
    shelf: number;
  } | null>(null);

  const follow = (backdrop: HTMLElement, dx: number | null): void => {
    const indent = wrapperRef.current?.querySelector<HTMLElement>(
      '[data-slot="sidebar-indent"]',
    );
    for (const element of [backdrop, indent]) {
      if (dx === null) element?.style.removeProperty('--shelf-drag');
      else element?.style.setProperty('--shelf-drag', `${-dx}px`);
    }
    backdrop.toggleAttribute('data-swiping', dx !== null);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      x: event.clientX,
      dx: 0,
      t: event.timeStamp,
      speed: 0,
      shelf: event.currentTarget.getBoundingClientRect().left,
    };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const current = drag.current;
    if (current === null) return;
    const dx = Math.min(0, event.clientX - current.x);
    current.speed =
      (current.dx - dx) / Math.max(1, event.timeStamp - current.t);
    current.dx = dx;
    current.t = event.timeStamp;
    if (dx < -STRIP_TAP_SLOP) follow(event.currentTarget, dx);
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
    const current = drag.current;
    drag.current = null;
    if (current === null) return;
    const tap = current.dx > -STRIP_TAP_SLOP;
    if (
      tap ||
      -current.dx > current.shelf * STRIP_CLOSE_SHARE ||
      current.speed > STRIP_CLOSE_SPEED
    ) {
      setOpenMobile(false);
    }
    follow(event.currentTarget, null);
  };

  const onPointerCancel = (event: React.PointerEvent<HTMLDivElement>): void => {
    drag.current = null;
    follow(event.currentTarget, null);
  };

  return (
    <Drawer.Backdrop
      data-slot="shelf-backdrop"
      className={cn('shelf-push-left touch-none', SHELF_BACKDROP)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    />
  );
}

/**
 * SB-01 with the rail RL-01 (KD-3). From 768 px: the rail on the frame, then the sidebar column — an empty cell
 * of the chrome row over the card. Collapsed, the card takes no width and its content leaves the focus order;
 * the rail stays. Below 768 px: the modal drawer SB-13 holding the same rail and the same card content.
 * `id` and the other props go to the card, the element the sidebar toggle controls.
 */
function Sidebar({
  rail,
  className,
  children,
  initialFocus,
  finalFocus,
  ...props
}: React.ComponentProps<'div'> & {
  /** The rail column, drawn on the frame left of the card and in the drawer. */
  rail: React.ReactNode;
  /** Mobile drawer only: element focused when the drawer opens. */
  initialFocus?: Drawer.Popup.Props['initialFocus'];
  /** Mobile drawer only: element focused when the drawer closes. */
  finalFocus?: Drawer.Popup.Props['finalFocus'];
}) {
  const { isMobile, open, state, openMobile, setOpenMobile } = useSidebar();
  const t = useTranslations('common');

  if (isMobile) {
    // SB-13: the shelf lies still under the page, which `SidebarInset` moves aside; opening by edge swipe is not
    // offered (no `Drawer.SwipeArea`).
    return (
      <Drawer.Root
        open={openMobile}
        onOpenChange={setOpenMobile}
        swipeDirection="left"
        // A tap on the page strip is told apart from a drag by `PageStripBackdrop`.
        disablePointerDismissal
      >
        <Drawer.Portal>
          <PageStripBackdrop />
          <Drawer.Viewport
            data-slot="sidebar-viewport"
            className={cn(SHELF_VIEWPORT, 'justify-start')}
          >
            <Drawer.Popup
              {...props}
              initialFocus={initialFocus}
              finalFocus={finalFocus}
              role="dialog"
              aria-modal="true"
              aria-label={t('chatHistory')}
              data-sidebar="sidebar"
              data-slot="sidebar"
              data-mobile="true"
              className={cn(
                SHELF_POPUP,
                'relative flex-row border-r text-sidebar-foreground w-(--drawer-left-width)',
                className,
              )}
            >
              {/* First in the shelf's Tab order, for the keyboard and a screen reader: seen only while focused. */}
              <Button
                variant="ghost"
                size="icon"
                className="pointer-events-none absolute top-2 right-2 z-10 bg-sidebar opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100 touch:size-9"
                aria-label={t('closeMenu')}
                onClick={() => setOpenMobile(false)}
              >
                <XIcon aria-hidden />
              </Button>
              {rail}
              <div className="flex min-w-0 flex-1 flex-col">{children}</div>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
    );
  }

  return (
    <div
      data-slot="sidebar"
      data-state={state}
      className="hidden min-h-0 shrink-0 text-sidebar-foreground md:flex"
    >
      {rail}
      <div
        data-slot="sidebar-column"
        className={cn(
          'flex flex-col overflow-hidden transition-[width] duration-(--duration-panel) ease-(--ease-panel) group-data-resizing/sidebar-wrapper:transition-none',
          open ? 'w-(--sidebar-width)' : 'w-0',
        )}
      >
        <div aria-hidden className="h-(--chrome-height) shrink-0" />
        <div
          {...props}
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
          inert={!open}
          className={cn(
            'flex min-h-0 w-(--sidebar-width) flex-1 flex-col rounded-l-lg border-y border-l bg-sidebar',
            // Hidden at the end of the collapse, shown at the start of the expansion (chat-shell UXRD, SB-12).
            !open &&
              'invisible [transition:visibility_0s_linear_var(--duration-panel)]',
            className,
          )}
        >
          {children}
        </div>
      </div>
      {open && <SidebarResizeHandle />}
    </div>
  );
}

/**
 * SB-15 on the line between the two cards: a 12 px grab zone below the chrome row. While dragged the width goes
 * straight into the shell root's style, with no React render per move, and transitions and text selection are off;
 * the release and the keys keep it. The window still narrows the drawn width (`SIDEBAR_DRAWN_WIDTH`).
 */
function SidebarResizeHandle() {
  const t = useTranslations('common');
  const { width, saveWidth, roomBeside, wrapperRef } = useSidebar();
  const drag = React.useRef<{ x: number; from: number; to: number } | null>(
    null,
  );

  const drawnWidth = (): number =>
    wrapperRef.current
      ?.querySelector('[data-slot="sidebar-column"]')
      ?.getBoundingClientRect().width ?? width;
  const room = (): number => {
    const workspace =
      wrapperRef.current?.style.getPropertyValue('--workspace-width');
    return roomBeside(workspace ? Number.parseFloat(workspace) : 0);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const from = drawnWidth();
    drag.current = { x: event.clientX, from, to: from };
    wrapperRef.current?.setAttribute('data-resizing', '');
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const current = drag.current;
    if (current === null) return;
    current.to = clampSidebarWidth(
      current.from + event.clientX - current.x,
      room(),
    );
    wrapperRef.current?.style.setProperty('--sidebar-saved', `${current.to}px`);
    event.currentTarget.setAttribute('aria-valuenow', String(current.to));
  };

  const endDrag = (): void => {
    const current = drag.current;
    if (current === null) return;
    drag.current = null;
    wrapperRef.current?.removeAttribute('data-resizing');
    saveWidth(current.to);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    const target =
      event.key === 'ArrowRight'
        ? drawnWidth() + step
        : event.key === 'ArrowLeft'
          ? drawnWidth() - step
          : event.key === 'Home'
            ? SIDEBAR_MIN_WIDTH
            : event.key === 'End'
              ? SIDEBAR_MAX_WIDTH
              : null;
    if (target === null) return;
    event.preventDefault();
    saveWidth(clampSidebarWidth(target, room()));
  };

  return (
    // Above the content column, which stands over the shelves' layer below 1024 px.
    <div className="relative z-40 w-0 shrink-0">
      <div
        role="separator"
        tabIndex={0}
        aria-label={t('resizeSidebar')}
        aria-orientation="vertical"
        aria-valuenow={width}
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        data-slot="sidebar-resize-handle"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        className="absolute top-(--chrome-height) bottom-0 -left-1.5 w-3 cursor-col-resize touch-none before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 hover:before:bg-border-hairline group-data-resizing/sidebar-wrapper:before:bg-border-hairline"
      />
    </div>
  );
}

/**
 * The content column, `main`. From 768 px its pseudo-elements draw the content card below the chrome row: the
 * background behind the content and the 1 px border above it. The left corners are square while the sidebar card
 * stands next to it and round once the collapse has finished.
 * It is wrapped in `Drawer.Indent`, which moves it aside while a shelf is open (KD-8): `shelf` names the open one.
 */
function SidebarInset({
  className,
  shelf,
  ...props
}: React.ComponentProps<'main'> & { shelf?: 'left' | 'right' }) {
  const { open } = useSidebar();
  return (
    <Drawer.Indent
      data-slot="sidebar-indent"
      data-shelf={shelf}
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col',
        // Over the shelves' layer while one can open; the page follows a swipe without lag.
        'max-lg:relative max-lg:z-30 max-lg:shelf-transition in-[body:has([data-slot=shelf-backdrop][data-swiping])]:transition-none!',
        'data-[shelf=left]:shelf-push-left data-[shelf=right]:shelf-push-right',
      )}
    >
      <main
        data-slot="sidebar-inset"
        className={cn(
          'relative isolate flex min-h-0 min-w-0 flex-1 flex-col bg-background',
          'md:bg-transparent',
          'md:before:pointer-events-none md:before:absolute md:before:inset-x-0 md:before:top-(--chrome-height) md:before:bottom-0 md:before:-z-10 md:before:rounded-r-lg md:before:bg-background',
          'md:after:pointer-events-none md:after:absolute md:after:inset-x-0 md:after:top-(--chrome-height) md:after:bottom-0 md:after:z-50 md:after:rounded-r-lg md:after:border md:after:border-border',
          open
            ? 'md:[clip-path:inset(0_round_0_0_var(--radius-lg)_0)]'
            : 'md:[clip-path:inset(0_round_0_0_var(--radius-lg)_var(--radius-lg))] md:[transition:clip-path_0s_linear_var(--duration-panel)] md:before:rounded-l-lg md:before:[transition:border-radius_0s_linear_var(--duration-panel)] md:after:rounded-l-lg md:after:[transition:border-radius_0s_linear_var(--duration-panel)]',
          className,
        )}
        {...props}
      />
    </Drawer.Indent>
  );
}

function SidebarHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn('flex flex-col gap-2 p-2', className)}
      {...props}
    />
  );
}

function SidebarContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn(
        // `relative`: an `sr-only` child is absolute, and without a positioned scroller it scrolls the window instead.
        'no-scrollbar relative flex min-h-0 flex-1 flex-col gap-0 overflow-auto',
        className,
      )}
      {...props}
    />
  );
}

function SidebarGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-group"
      data-sidebar="group"
      className={cn('relative flex w-full min-w-0 flex-col p-2', className)}
      {...props}
    />
  );
}

function SidebarGroupLabel({
  className,
  render,
  ...props
}: useRender.ComponentProps<'div'> & React.ComponentProps<'div'>) {
  return useRender({
    defaultTagName: 'div',
    props: mergeProps<'div'>(
      {
        className: cn(
          'flex h-7 shrink-0 items-center rounded-md px-2 text-caption leading-5 font-normal text-subtle-foreground focus-inset [&>svg]:size-4 [&>svg]:shrink-0',
          className,
        ),
      },
      props,
    ),
    render,
    state: {
      slot: 'sidebar-group-label',
      sidebar: 'group-label',
    },
  });
}

function SidebarMenu({ className, ...props }: React.ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn('flex w-full min-w-0 flex-col gap-1', className)}
      {...props}
    />
  );
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<'li'>) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn('group/menu-item relative', className)}
      {...props}
    />
  );
}

/**
 * A 28 px row (SB-03, SB-06, the panel's sections; 40 px under a finger). Hover fills at once; the selected row is
 * the `--state-active` fill alone, same text and weight, unchanged under hover (foundations, «Выбор»).
 */
const SIDEBAR_MENU_BUTTON =
  'peer/menu-button group/menu-button flex h-(--sidebar-row) w-full items-center gap-2 overflow-hidden rounded-md px-2 text-left text-ui font-normal text-sidebar-foreground focus-inset group-has-data-[sidebar=menu-action]/menu-item:pr-8 hover:bg-state-hover active:bg-state-active disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-active:bg-state-active data-active:hover:bg-state-active [&_svg]:size-4 [&_svg]:shrink-0 [&>span:last-child]:truncate';

function SidebarMenuButton({
  render,
  isActive = false,
  className,
  ...props
}: useRender.ComponentProps<'button'> &
  React.ComponentProps<'button'> & {
    isActive?: boolean;
  }) {
  return useRender({
    defaultTagName: 'button',
    props: mergeProps<'button'>(
      {
        className: cn(SIDEBAR_MENU_BUTTON, className),
      },
      props,
    ),
    render,
    state: {
      slot: 'sidebar-menu-button',
      sidebar: 'menu-button',
      active: isActive,
    },
  });
}

function SidebarMenuAction({
  className,
  render,
  showOnHover = false,
  ...props
}: useRender.ComponentProps<'button'> &
  React.ComponentProps<'button'> & {
    showOnHover?: boolean;
  }) {
  return useRender({
    defaultTagName: 'button',
    props: mergeProps<'button'>(
      {
        className: cn(
          'absolute top-1/2 right-0 flex size-7 -translate-y-1/2 items-center justify-center rounded-md p-0 text-subtle-foreground focus-inset hover:bg-state-hover hover:text-muted-foreground data-popup-open:bg-state-active data-popup-open:text-muted-foreground touch:size-9 [&>svg]:size-4 [&>svg]:shrink-0',
          showOnHover &&
            'group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 aria-expanded:opacity-100 data-popup-open:opacity-100 md:opacity-0',
          className,
        ),
      },
      props,
    ),
    render,
    state: {
      slot: 'sidebar-menu-action',
      sidebar: 'menu-action',
    },
  });
}

export {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
};
