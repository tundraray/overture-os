'use client';

import { Drawer } from '@base-ui/react/drawer';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  usePanelRef,
  type Layout,
  type LayoutChangedMeta,
  type PanelSize,
} from 'react-resizable-panels';
import { useTranslations } from 'use-intl';

import {
  WORKSPACE_ID,
  type PanelFocus,
  type PanelStore,
} from '@overture-os/client';
import { SIDEBAR_MIN_WIDTH } from '@overture-os/contracts';

import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from './resizable';
import { FEED_MIN_WIDTH } from './shell';
import {
  SHELF_BACKDROP,
  SHELF_POPUP,
  SHELF_VIEWPORT,
  SidebarInset,
  useSidebar,
} from './sidebar';
import { useMediaQuery } from './use-media-query';
import { cn } from './utils';

/** From this width the panel stands beside the feed; below it, it is a shelf over the feed. */
export const PANEL_BESIDE_QUERY = '(min-width: 1024px)';

/** Panel id inside the shell's `ResizablePanelGroup`; its share of the group comes back in `onLayoutChanged`. */
const WORKSPACE_PANEL_ID = 'workspace';

/** The panel's minimum (WS-02); the feed's minimum is `FEED_MIN_WIDTH` of the sidebar settings. */
const WORKSPACE_MIN_WIDTH_PX = 360;
const WORKSPACE_MIN_WIDTH = `${WORKSPACE_MIN_WIDTH_PX}px`;
/** The 1 px line of the panel's handle: part of the room the open panel takes. */
const WORKSPACE_HANDLE_PX = 1;

/** Width the panel opens with until the user drags it: 40 % of the main area. */
const WORKSPACE_DEFAULT_SIZE = '40%';

const KEY_STEP_PX = 16;
const KEY_STEP_LARGE_PX = 64;

type WorkspacePanelProps = {
  /** Size to open with: the width chosen earlier in this tab session (percent of the group) or the default. */
  defaultSize: number | string;
  /** The panel dragged down to its collapsed size. */
  onClose: () => void;
  /** The panel's width with its handle line while it is open, null once it closes: the sidebar yields to it (D-18). */
  onWidthChange: (width: number | null) => void;
  /** The panel's content: its tab row with «+» and «×», and the selected tab's body. */
  children: ReactNode;
};

/**
 * WS-01…WS-03, the panel of tabs (feed-widgets UXRD FW-01): the resize handle and the collapsible panel;
 * rendered as direct children of the shell's `ResizablePanelGroup`, and only while the panel is open from 1024 px.
 * Inside the content card it is in the sidebar's tone with its own border on the left and the card's top right
 * corner; its chrome row above the card holds the content's pills (chat-shell UXRD WS-01).
 */
function WorkspacePanel({
  defaultSize,
  onClose,
  onWidthChange,
  children,
}: WorkspacePanelProps) {
  const t = useTranslations('shell.panel');
  const panelRef = usePanelRef();
  const asideRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const element = asideRef.current;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined)
        onWidthChange(entry.contentRect.width + WORKSPACE_HANDLE_PX);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      onWidthChange(null);
    };
  }, [onWidthChange]);

  // A drag past the collapse threshold closes the panel instead of leaving an open, zero-width one.
  const closeWhenCollapsed = (
    size: PanelSize,
    _id: string | number | undefined,
    previous: PanelSize | undefined,
  ) => {
    if (previous !== undefined && previous.inPixels > 0 && size.inPixels === 0)
      onClose();
  };

  // WS-02 keyboard steps in pixels (UXRD 6.22); runs before the library's own percent-based handler.
  const resizeByKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    const panel = panelRef.current;
    if (panel === null) return;
    const step = event.shiftKey ? KEY_STEP_LARGE_PX : KEY_STEP_PX;
    const width = panel.getSize().inPixels;
    // The handle sits on the panel's left edge: moving it left widens the panel.
    if (event.key === 'ArrowLeft') panel.resize(`${width + step}px`);
    else if (event.key === 'ArrowRight')
      panel.resize(`${Math.max(WORKSPACE_MIN_WIDTH_PX, width - step)}px`);
    else if (event.key === 'End') panel.resize(WORKSPACE_MIN_WIDTH);
    else return;
    event.preventDefault();
  };

  return (
    <>
      {/* The line is the panel's left border: it starts where the card does, below the chrome row. */}
      <ResizableHandle
        aria-label={t('resize')}
        className="mt-(--chrome-height)"
        onKeyDownCapture={resizeByKeyboard}
      />
      <ResizablePanel
        id={WORKSPACE_PANEL_ID}
        panelRef={panelRef}
        defaultSize={defaultSize}
        minSize={WORKSPACE_MIN_WIDTH}
        collapsible
        collapsedSize={0}
        onResize={closeWhenCollapsed}
        // The library's wrapper scrolls by default; absolutely placed text inside the tabs' lists (screen-reader
        // labels) would stretch it and let a scroll into view move the tab strip. Only the lists inside scroll.
        style={{ overflow: 'clip' }}
      >
        <aside
          ref={asideRef}
          id={WORKSPACE_ID}
          aria-label={t('name')}
          className="relative isolate flex h-full min-w-0 flex-col before:pointer-events-none before:absolute before:inset-x-0 before:top-(--chrome-height) before:bottom-0 before:-z-10 before:rounded-tr-lg before:bg-sidebar"
        >
          {children}
        </aside>
      </ResizablePanel>
    </>
  );
}

type WorkspaceDrawerProps = {
  panel: PanelStore;
  open: boolean;
  onClose: () => void;
  /** Where focus returns once the drawer closes; false leaves it where it is. */
  returnFocus: () => HTMLElement | false | null;
  children: ReactNode;
};

/**
 * The same panel below 1024 px: the shelf on the right (chat-shell UXRD WS-01, KD-8), under the page, which moves
 * left by the shelf's width — below 768 px the whole screen (feed-widgets UXRD KD-5); with the same tab row on top.
 * Its first focus follows the panel store's request (design-beside.md, KD-4): the beside conversation's field after
 * "Ask aside", otherwise the selected pill; Esc, «×» and a tap on the page close it and focus returns to `returnFocus`.
 */
function WorkspaceDrawer({
  panel,
  open,
  onClose,
  returnFocus,
  children,
}: WorkspaceDrawerProps) {
  const t = useTranslations('shell.panel');
  // The tab row takes the request as the shelf opens; the shelf's first focus still needs to know what it was. A shelf
  // opened without a request (the panel button) starts on the pill.
  const requested = useRef<PanelFocus>('pill');
  useEffect(
    () =>
      panel.subscribe((state, previous) => {
        if (state.focusPending !== null) requested.current = state.focusPending;
        else if (!state.open && previous.open) requested.current = 'pill';
      }),
    [panel],
  );
  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => !next && onClose()}
      swipeDirection="right"
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          data-slot="shelf-backdrop"
          className={cn('shelf-push-right', SHELF_BACKDROP)}
        />
        <Drawer.Viewport className={cn(SHELF_VIEWPORT, 'justify-end')}>
          <Drawer.Popup
            id={WORKSPACE_ID}
            aria-label={t('name')}
            initialFocus={() =>
              (requested.current === 'beside-composer'
                ? document.querySelector<HTMLElement>(
                    '[data-shell-focus="beside-composer"]',
                  )
                : null) ??
              selectedPillElement() ??
              true
            }
            finalFocus={returnFocus}
            className={cn(
              SHELF_POPUP,
              'w-(--drawer-right-width) flex-col border-l',
            )}
          >
            {children}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

/** The selected pill of the tab row, where focus goes when a tab opens from the feed (feed-widgets UXRD KD-7). */
export function selectedPillElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    '[data-panel-pill][aria-selected="true"]',
  );
}

/** The header's panel button (HD-04) or "Progress and outcome": where focus returns when the panel or the drawer closes. */
export function toggleElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    '[data-shell-focus="workspace-toggle"]',
  );
}

export function WorkspaceLayout({
  panel,
  workspaceAllowed,
  workspaceReady,
  children,
  renderPanel,
  after,
}: {
  panel: PanelStore;
  workspaceAllowed: boolean;
  /** While false the panel keeps its place beside the feed and is empty; the shelf waits. */
  workspaceReady: boolean;
  children: (open: boolean, toggle: () => void) => ReactNode;
  renderPanel: (hide: () => void) => ReactNode;
  after?: ReactNode;
}) {
  const workspaceOpen = useSyncExternalStore(
    panel.subscribe,
    () => panel.getState().open,
    () => false,
  );
  // The dragged width lives for the tab session only.
  const [workspaceSize, setWorkspaceSize] = useState<number>();
  const desktop = useMediaQuery(PANEL_BESIDE_QUERY);
  const workspaceVisible = workspaceOpen && desktop && workspaceAllowed;
  const {
    open: sidebarOpen,
    setOpen: setSidebarOpen,
    setWorkspaceWidth,
    roomBeside,
  } = useSidebar();
  const sidebarOpenRef = useRef(sidebarOpen);
  const sidebarFoldedRef = useRef(false);
  const hidePanel = useCallback((): void => {
    if (panel.getState().open) panel.toggle();
  }, [panel]);

  // Even a 240 px sidebar leaves the panel less than its minimum beside the feed.
  const noRoomForBoth = useCallback(
    (): boolean =>
      roomBeside(WORKSPACE_MIN_WIDTH_PX + WORKSPACE_HANDLE_PX) <
      SIDEBAR_MIN_WIDTH,
    [roomBeside],
  );

  // The user expanding the sidebar while the panel folded it takes the fold over; with no room for both the panel
  // closes, since the user chose the sidebar (SB-12).
  useEffect(() => {
    sidebarOpenRef.current = sidebarOpen;
    if (!sidebarOpen || !sidebarFoldedRef.current) return;
    sidebarFoldedRef.current = false;
    if (noRoomForBoth()) hidePanel();
  }, [sidebarOpen, noRoomForBoth, hidePanel]);

  // Whoever opened the panel (the header, a card, the menu «+»), and however narrow the window gets
  // while it stays open, it folds a sidebar that leaves no room.
  useEffect(() => {
    if (!workspaceVisible) {
      if (sidebarFoldedRef.current) {
        sidebarFoldedRef.current = false;
        setSidebarOpen(true, { persist: false });
      }
      return;
    }
    const foldWithoutRoom = (): void => {
      if (sidebarOpenRef.current && noRoomForBoth()) {
        setSidebarOpen(false, { persist: false });
        sidebarFoldedRef.current = true;
      }
    };
    foldWithoutRoom();
    window.addEventListener('resize', foldWithoutRoom);
    return () => window.removeEventListener('resize', foldWithoutRoom);
  }, [workspaceVisible, setSidebarOpen, noRoomForBoth]);

  const workspaceShelfOpen =
    workspaceOpen && workspaceAllowed && workspaceReady && !desktop;

  // Esc on the shelf: back to the button that opened the selected tab while it is on screen, else the panel button.
  const returnFocusElement = (): HTMLElement | false | null => {
    // An outline row closed the shelf and put focus on its message in the feed: it stays there (DC-13). The shelf may
    // already be out of the page when this is asked; focus still on an element then is outside it.
    const active = document.activeElement;
    const shelf = document.getElementById(WORKSPACE_ID);
    if (
      active !== null &&
      active !== document.body &&
      !(shelf?.contains(active) ?? false)
    )
      return false;
    const key = panel.getState().selected;
    return (key === null ? null : panel.openerOf(key)) ?? toggleElement();
  };

  // «×» or the panel button hides the panel: focus goes to the panel button (chat-shell, «Порядок фокуса»);
  // the resize library moves focus to its handle while the panel goes, so it is put back explicitly.
  const closeWorkspace = (): void => {
    hidePanel();
    toggleElement()?.focus();
  };

  const toggleWorkspace = (): void => {
    if (workspaceOpen) closeWorkspace();
    else panel.toggle();
  };

  const rememberWorkspaceSize = (
    layout: Layout,
    meta: LayoutChangedMeta,
  ): void => {
    const size = layout[WORKSPACE_PANEL_ID];
    if (meta.isUserInteraction && size !== undefined && size > 0)
      setWorkspaceSize(size);
  };

  return (
    <SidebarInset
      className="min-h-0 min-w-0"
      shelf={workspaceShelfOpen ? 'right' : undefined}
    >
      <ResizablePanelGroup
        orientation="horizontal"
        onLayoutChanged={rememberWorkspaceSize}
      >
        <ResizablePanel
          id="chat"
          minSize={`${FEED_MIN_WIDTH}px`}
          className="flex flex-col"
          style={{ overflow: 'hidden' }}
        >
          {children(workspaceOpen && workspaceAllowed, toggleWorkspace)}
        </ResizablePanel>
        {workspaceVisible && (
          <WorkspacePanel
            defaultSize={
              workspaceSize === undefined
                ? WORKSPACE_DEFAULT_SIZE
                : `${workspaceSize}%`
            }
            onClose={closeWorkspace}
            onWidthChange={setWorkspaceWidth}
          >
            {workspaceReady && renderPanel(closeWorkspace)}
          </WorkspacePanel>
        )}
      </ResizablePanelGroup>
      {workspaceAllowed && !desktop && (
        <WorkspaceDrawer
          panel={panel}
          open={workspaceShelfOpen}
          onClose={hidePanel}
          returnFocus={returnFocusElement}
        >
          {renderPanel(hidePanel)}
        </WorkspaceDrawer>
      )}
      {after}
    </SidebarInset>
  );
}
