'use client';

import { Drawer } from '@base-ui/react/drawer';
import { mergeProps } from '@base-ui/react/merge-props';
import { PanelLeftIcon, PanelLeftOpenIcon, XIcon } from 'lucide-react';
import * as React from 'react';
import { useStore } from 'zustand';

import {
  createSidebarStore,
  sidebarSettingsOf,
  type SidebarStore,
} from '@overture-os/client';
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from '@overture-os/contracts';

import {
  clampSidebarWidth,
  cn,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_DRAWN_WIDTH,
  sidebarRoom,
} from '../lib';

import { Button } from './button';

const MOBILE_BREAKPOINT = 768;
const MOBILE_QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

function subscribeMobileViewport(onChange: () => void) {
  const mql = window.matchMedia(MOBILE_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

/** The viewport is narrower than 768 px now. */
export function isMobileViewport(): boolean {
  return window.innerWidth < MOBILE_BREAKPOINT;
}

// The server cannot know the viewport width; it renders the desktop branch, as before hydration.
function getServerSnapshot() {
  return false;
}

export function useIsMobile() {
  return React.useSyncExternalStore(
    subscribeMobileViewport,
    isMobileViewport,
    getServerSnapshot,
  );
}

/** Keyboard steps in px. */
const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;

type SetSidebarOpenOptions = {
  /** `false` changes the state without saving the choice (a temporary collapse). */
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
  /** The settings the sidebar is drawn by, and where each is kept. */
  settings: SidebarStore;
  /** The width in force in px, 240–460. */
  width: number;
  /** Keeps a width the user chose with the handle. */
  saveWidth: (width: number) => void;
  /** The open workspace's width with its handle line, or null once it closes; the sidebar yields to it. */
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
 * The shell root. From 768 px it is the window frame: the frame
 * tone with an 8 px edge on the right and at the bottom; the rail and the chrome row sit on it, the sidebar and
 * the content are cards. Below 768 px there is no frame: the page fills the screen.
 */
function SidebarProvider({
  defaultOpen = true,
  defaultWidth = SIDEBAR_DEFAULT_WIDTH,
  onOpenChange,
  onWidthChange,
  defaultProject,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  defaultOpen?: boolean;
  defaultWidth?: number;
  /** The project the first frame belongs to, with its settings. */
  defaultProject?: Parameters<typeof createSidebarStore>[0]['project'];
  /** The ordinary settings alone: a project's are kept apart. */
  onOpenChange?: (open: boolean) => void;
  onWidthChange?: (width: number) => void;
}) {
  const isMobile = useIsMobile();
  const [openMobile, setOpenMobile] = React.useState(false);

  const [settings] = React.useState(() =>
    createSidebarStore({
      ordinary: { sidebarOpen: defaultOpen, sidebarWidth: defaultWidth },
      saveOrdinary: (change) => {
        if ('sidebarOpen' in change) onOpenChange?.(change.sidebarOpen);
        else onWidthChange?.(change.sidebarWidth);
      },
      project: defaultProject,
    }),
  );

  const open = useStore(
    settings,
    (state) => !state.folded && sidebarSettingsOf(state).sidebarOpen,
  );

  const width = useStore(
    settings,
    (state) => sidebarSettingsOf(state).sidebarWidth,
  );

  const placed = useStore(settings, (state) => state.placed);
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  // The frame with a project's settings is laid out while the transitions are off, then they are back.
  React.useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    if (placed === 0 || wrapper === null) return;

    wrapper.getBoundingClientRect();
    wrapper.removeAttribute('data-placed');
  }, [placed]);

  // A drawer left open while widening the window stays closed when it narrows again.
  React.useEffect(() => {
    if (!isMobile && openMobile) setOpenMobile(false);
  }, [isMobile, openMobile]);

  const setOpen = React.useCallback(
    (
      value: boolean | ((value: boolean) => boolean),
      { persist = true }: SetSidebarOpenOptions = {},
    ) => {
      const openState = typeof value === 'function' ? value(open) : value;
      settings.fold(!persist && !openState);
      if (persist) settings.change({ sidebarOpen: openState });
    },
    [open, settings],
  );

  const saveWidth = React.useCallback(
    (next: number) => {
      // The drag wrote the width straight into the root's style; state takes it over from here.
      wrapperRef.current?.style.setProperty('--sidebar-saved', `${next}px`);
      if (next !== width) settings.change({ sidebarWidth: next });
    },
    [width, settings],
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

  const toggleSidebar = React.useCallback(
    () =>
      isMobile ? setOpenMobile((open) => !open) : setOpen((open) => !open),
    [isMobile, setOpen, setOpenMobile],
  );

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
      settings,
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
      settings,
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
        data-placed={placed === 0 ? undefined : placed}
        style={
          {
            '--sidebar-saved': `${width}px`,
            '--sidebar-width': SIDEBAR_DRAWN_WIDTH,
            ...style,
          } as React.CSSProperties
        }
        className={cn(
          'group/sidebar-wrapper flex h-dvh w-full overflow-hidden md:bg-frame md:pr-(--frame-edge) md:pb-(--frame-edge) data-resizing:cursor-col-resize data-resizing:select-none data-placed:[--duration-panel:0ms]',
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
 * The shelves below 768 px (left) and 1024 px (right): the popup lies still under the page; the page and a
 * transparent backdrop over its visible strip move aside by the shelf's width and follow a swipe. No scrim, no blur,
 * no shadow.
 */
export const SHELF_VIEWPORT = 'fixed inset-0 z-20 flex';
export const SHELF_BACKDROP =
  'fixed inset-0 z-40 shelf-transition data-starting-style:translate-none data-ending-style:translate-none data-swiping:transition-none';
// Base UI writes a drag transform on the popup; the shelf stays put. The visibility transition keeps the popup
// mounted until the page has slid back over it.
export const SHELF_POPUP =
  'flex h-full border-border-seam bg-sidebar outline-none transform-none! transition-[visibility] duration-(--duration-panel) data-ending-style:invisible data-swiping:select-none';

/** A drag of the page strip this far, or this fast (px/ms), closes the shelf. */
const STRIP_CLOSE_SHARE = 1 / 3;
const STRIP_CLOSE_SPEED = 0.5;
/** A press that moves less than this is a tap. */
const STRIP_TAP_SLOP = 8;

/**
 * The left shelf's backdrop over the visible page strip: Base UI starts a swipe only on the popup, so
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
 * From 768 px: the rail on the frame, then the sidebar column — an empty cell
 * of the chrome row over the card. Collapsed, the card takes no width and its content leaves the focus order;
 * the rail stays. Below 768 px: the modal drawer holding the same rail and the same card content.
 * `id` and the other props go to the card, the element the sidebar toggle controls.
 */
function Sidebar({
  rail,
  labels,
  className,
  children,
  initialFocus,
  finalFocus,
  ...props
}: React.ComponentProps<'div'> & {
  /** The rail column, drawn on the frame left of the card and in the drawer. */
  rail: React.ReactNode;
  labels: { history: string; close: string; resize: string };
  /** Mobile drawer only: element focused when the drawer opens. */
  initialFocus?: Drawer.Popup.Props['initialFocus'];
  /** Mobile drawer only: element focused when the drawer closes. */
  finalFocus?: Drawer.Popup.Props['finalFocus'];
}) {
  const { isMobile, open, state, openMobile, setOpenMobile } = useSidebar();

  if (isMobile) {
    // The shelf lies still under the page, which `SidebarInset` moves aside; opening by edge swipe is not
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
              aria-label={labels.history}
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
                aria-label={labels.close}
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
            // Hidden at the end of the collapse, shown at the start of the expansion.
            !open &&
              'invisible [transition:visibility_0s_linear_var(--duration-panel)]',
            className,
          )}
        >
          {children}
        </div>
      </div>
      {open && <SidebarResizeHandle label={labels.resize} />}
    </div>
  );
}

/** The width a key asks for; null for a key that does not resize. */
function keyedWidth(
  key: string,
  step: number,
  drawnWidth: () => number,
): number | null {
  switch (key) {
    case 'ArrowRight':
      return drawnWidth() + step;
    case 'ArrowLeft':
      return drawnWidth() - step;
    case 'Home':
      return SIDEBAR_MIN_WIDTH;
    case 'End':
      return SIDEBAR_MAX_WIDTH;
    default:
      return null;
  }
}

/**
 * On the line between the two cards: a 12 px grab zone below the chrome row. While dragged the width goes
 * straight into the shell root's style, with no React render per move, and transitions and text selection are off;
 * the release and the keys keep it. The window still narrows the drawn width (`SIDEBAR_DRAWN_WIDTH`).
 */
function SidebarResizeHandle({ label }: { label: string }) {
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

    const target = keyedWidth(event.key, step, drawnWidth);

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
        aria-label={label}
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
 * It is wrapped in `Drawer.Indent`, which moves it aside while a shelf is open: `shelf` names the open one.
 */
function SidebarInset({
  className,
  shelf,
  ...props
}: React.ComponentProps<'main'> & { shelf?: 'left' | 'right' }) {
  const { open, isMobile, openMobile } = useSidebar();
  return (
    <Drawer.Indent
      data-slot="sidebar-indent"
      data-shelf={isMobile && openMobile ? 'left' : shelf}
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

export { Sidebar, SidebarInset, SidebarProvider, useSidebar };

export const RAIL_BUTTON =
  'relative flex size-(--rail-button) shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground aria-[current=page]:bg-state-active aria-[current=page]:text-foreground data-popup-open:bg-state-active data-popup-open:text-foreground [&_svg]:size-4 touch:[&_svg]:size-5';

export function SidebarToggle(props: React.ComponentProps<'button'>) {
  const { open, toggleSidebar } = useSidebar();
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      {...mergeProps<'button'>(
        {
          className:
            'text-subtle-foreground hover:text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-subtle-foreground aria-expanded:hover:bg-state-hover aria-expanded:hover:text-muted-foreground',
          'aria-expanded': open,
          onClick: toggleSidebar,
        },
        props,
      )}
    >
      {open ? <PanelLeftIcon aria-hidden /> : <PanelLeftOpenIcon aria-hidden />}
    </Button>
  );
}

export function ShellHeader({
  className,
  ...props
}: React.ComponentProps<'header'>) {
  return (
    <header
      className={cn(
        '@container/header flex min-h-(--chrome-height) shrink-0 flex-wrap items-center gap-x-1 px-2 max-md:border-b max-md:border-border-seam max-md:bg-surface-scrim md:flex-nowrap md:px-4',
        className,
      )}
      {...props}
    />
  );
}
