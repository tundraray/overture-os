'use client';

import {
  useEffect,
  useRef,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { useTranslations } from 'next-intl';
import { usePanelRef, type PanelSize } from 'react-resizable-panels';
import { useStore } from 'zustand';
import { ResizableHandle, ResizablePanel } from '@/components/ui/resizable';
import {
  SHELF_BACKDROP,
  SHELF_POPUP,
  SHELF_VIEWPORT,
} from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';
import { shellTargetElement } from '@/lib/focus';
import { useShellServices } from '@/lib/shell/shell-services';
import { WORKSPACE_ID, type PanelFocus } from '@/lib/shell/panel-store';

/** Panel id inside the shell's `ResizablePanelGroup`; its share of the group comes back in `onLayoutChanged`. */
export const WORKSPACE_PANEL_ID = 'workspace';

/** The panel's minimum (WS-02); the feed's minimum is `FEED_MIN_WIDTH` of the sidebar settings. */
export const WORKSPACE_MIN_WIDTH_PX = 360;
const WORKSPACE_MIN_WIDTH = `${WORKSPACE_MIN_WIDTH_PX}px`;
/** The 1 px line of the panel's handle: part of the room the open panel takes. */
export const WORKSPACE_HANDLE_PX = 1;

/** Width the panel opens with until the user drags it: 40 % of the main area. */
export const WORKSPACE_DEFAULT_SIZE = '40%';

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
export function WorkspacePanel({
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
export function WorkspaceDrawer({
  open,
  onClose,
  returnFocus,
  children,
}: WorkspaceDrawerProps) {
  const t = useTranslations('shell.panel');
  const { panel } = useShellServices();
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
                ? shellTargetElement('beside-composer')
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

/**
 * "Progress and outcome" (self-learning UXRD TR-01, create-and-test UXRD CT-06) of the header and of every test run card:
 * opens the conversation's tab «Test» or «Training» and leaves focus on the button (KD-6); a press on an open panel
 * hides it, as the panel button does.
 */
export function RunButton({
  className,
  children,
  ...props
}: ComponentProps<'button'> & { className: string }) {
  const t = useTranslations('shell.schema');
  const { panel } = useShellServices();
  const open = useStore(panel, (state) => state.open);
  return (
    <button
      {...props}
      type="button"
      className={className}
      aria-expanded={open}
      aria-controls={open ? WORKSPACE_ID : undefined}
      data-shell-focus="workspace-toggle"
      onClick={(event) => {
        const state = panel.getState();
        if (state.open) panel.toggle();
        else panel.open(state.threadId, { kind: 'run' }, event.currentTarget);
      }}
    >
      {children ?? t('runTitle')}
    </button>
  );
}
