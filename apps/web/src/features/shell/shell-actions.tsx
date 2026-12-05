'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAui } from '@assistant-ui/react';
import { useStore } from 'zustand';
import {
  focusAfterNewChat,
  focusShellTarget,
  isFinePointer,
} from '@/lib/focus';
import { isHeld, type LeaveGuard } from '@/features/shell/leave-guard';
import {
  adjacentThread,
  groupThreads,
} from '@/features/shell/history/group-threads';
import { listEntriesOf } from '@/features/shell/history/list-entries';
import { ThreadImportInput } from '@/features/shell/history/import-thread';
import { selectedPillElement } from '@/features/shell/workspace/workspace-panel';
import { parseShellRoute, threadPath } from '@/lib/shell-route';
import type { ShellServices } from '@/features/shell/shell-services';
import type {
  ShellStatusState,
  ShellStatusStore,
} from '@/features/shell/shell-status-store';

export type ShellActions = {
  /** Asks MC-11 first while unsaved changes are held (KD-4); the shortcut calls it too. */
  newChat: () => void;
  /** `router.push(href)` once MC-11 answers «leave»; at once while nothing is held. `ShellLink` leaves through it. */
  leaveTo: (href: string) => void;
  /** "Retry" for a failed history load of the thread body. */
  retryHistory: (remoteId: string) => void;
  /** "Retry" for a failed switch to a thread opened by URL. */
  retrySwitch: (threadId: string) => void;
  /** Ctrl/⌘+K: the command palette (history-organisation KD-5). */
  openPalette: () => void;
  /** Ctrl/⌘+/, the palette's command and the user menu: the "Keyboard shortcuts" window (HO-13). */
  openShortcuts: () => void;
  /** The palette or the shortcuts window closed itself. */
  closeShellDialog: () => void;
  /**
   * Alt+↑ / Alt+↓ on the screens of "Chats" (AC-11.1): the neighbour in the list's order, reading the next page from
   * its last loaded row; focus goes to the composer.
   */
  openAdjacentThread: (direction: 'previous' | 'next') => Promise<void>;
  /** Alt+[ / Alt+] in a conversation (AC-11.4): the tab round the row, announced by its visible name (MC-16). */
  selectAdjacentTab: (step: 1 | -1) => void;
  /** The palette in a conversation: the panel's last closed tab comes back. */
  reopenClosedTab: () => void;
  /** The button by "New chat" and the palette (HO-10): the file choice; the imported conversation then opens. */
  importFromFile: () => void;
};

/** The shell's window open over the screen: the command palette or "Keyboard shortcuts". */
export type ShellDialog = 'palette' | 'shortcuts' | null;

const ShellDialogContext = createContext<ShellDialog>(null);

/** Exported for `ShellLink`, which also renders outside the shell (a link without a guard there). */
export const ShellActionsContext = createContext<ShellActions | null>(null);
/** Exported for tests that render a bare `Thread`, which announces through the shell's announcer. */
export const ShellServicesContext = createContext<ShellServices | null>(null);

/**
 * KD-4: with nothing held `go()` runs at once, in the same tick — callers and tests expect `router.push`
 * synchronously; otherwise only after MC-11 answers "Leave without saving".
 */
export function leaveThenGo(leaveGuard: LeaveGuard, go: () => void): void {
  if (!isHeld(leaveGuard.getState())) {
    go();
    return;
  }
  void leaveGuard.confirmLeave().then((leave) => {
    if (leave) go();
  });
}

type ShellActionsProviderProps = {
  services: ShellServices;
  children: ReactNode;
};

/** Must render inside AssistantRuntimeProvider: retrySwitch drives the runtime's thread list. */
export function ShellActionsProvider({
  services,
  children,
}: ShellActionsProviderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const aui = useAui();
  const initialPathname = useRef(pathname);
  // "New chat" away from `/` focuses once the route has reached `/` (UXRD 7.4).
  const focusOnRoot = useRef(false);
  const [dialog, setDialog] = useState<ShellDialog>(null);
  // Mounted with the shell, not in the sidebar: the drawer below 768 px is unmounted while closed.
  const importInput = useRef<HTMLInputElement>(null);

  // Cold load of `/`: the composer gets focus only with a fine pointer; `/chat/<id>` is left alone.
  useEffect(() => {
    if (initialPathname.current === '/' && isFinePointer())
      focusShellTarget('composer');
  }, []);

  useEffect(() => {
    const pending = focusOnRoot.current;
    focusOnRoot.current = false;
    if (pending && pathname === '/') focusAfterNewChat();
  }, [pathname]);

  const actions = useMemo<ShellActions>(
    () => ({
      // No network: the server thread is created by the first send (initialize), never by "New chat".
      newChat: () =>
        leaveThenGo(services.leaveGuard, () => {
          if (pathname === '/') {
            focusAfterNewChat();
            return;
          }
          focusOnRoot.current = true;
          router.push('/');
        }),
      leaveTo: (href) =>
        leaveThenGo(services.leaveGuard, () => router.push(href)),
      retryHistory: (remoteId) =>
        void services.feeds.forThread(remoteId).load(),
      retrySwitch: (threadId) => aui.threads.switchToThread(threadId),
      openPalette: () => setDialog('palette'),
      openShortcuts: () => setDialog('shortcuts'),
      closeShellDialog: () => setDialog(null),
      openAdjacentThread: async (direction) => {
        const route = parseShellRoute(pathname);
        if (route.kind !== 'chat' && route.kind !== 'archive') return;
        const current = route.kind === 'chat' ? route.threadId : undefined;
        // The list's own order, read at the key press: the list itself may be off screen in the closed drawer.
        const neighbour = () => {
          const threads = aui.threads.getState();
          const { activityAt, savedLevels } = services.status.getState();
          const now = new Date();
          const { entries } = listEntriesOf({
            items: threads.threadItems,
            activityAt,
            savedLevels,
            createdCustom: services.listAdapter.createdCustom,
            now,
          });
          const { pinned, sections } = services.places.getState();
          return adjacentThread(
            groupThreads(entries, { pinned, sections }, now),
            current,
            direction,
            threads.hasMore,
          );
        };
        let next = neighbour();
        if (next?.kind === 'load-more') {
          // A failed page is logged by the runtime and shown by the list (SB-10); the key then does nothing.
          await aui.threads.loadMore();
          next = neighbour();
        }
        if (next?.kind !== 'open') return;
        const href = threadPath(next.remoteId);
        leaveThenGo(services.leaveGuard, () => {
          router.push(href);
          focusShellTarget('composer');
        });
      },
      selectAdjacentTab: (step) => {
        if (parseShellRoute(pathname).kind !== 'chat') return;
        if (!services.panel.selectAdjacent(step)) return;
        // The pill's visible name, read once it is drawn — a hidden panel mounts first (MC-16).
        requestAnimationFrame(() => {
          const name = selectedPillElement()?.textContent?.trim();
          if (name)
            services.announcer
              .getState()
              .announce('announce.tabSelected', { name });
        });
      },
      reopenClosedTab: () => {
        if (parseShellRoute(pathname).kind === 'chat')
          services.panel.reopenClosed();
      },
      importFromFile: () => importInput.current?.click(),
    }),
    [aui, pathname, router, services],
  );

  return (
    <ShellServicesContext.Provider value={services}>
      <ShellActionsContext.Provider value={actions}>
        <ShellDialogContext.Provider value={dialog}>
          <ThreadImportInput
            ref={importInput}
            onImported={(threadId) =>
              leaveThenGo(services.leaveGuard, () =>
                router.push(threadPath(threadId)),
              )
            }
          />
          {children}
        </ShellDialogContext.Provider>
      </ShellActionsContext.Provider>
    </ShellServicesContext.Provider>
  );
}

export function useShellActions(): ShellActions {
  const actions = useContext(ShellActionsContext);
  if (actions === null)
    throw new Error('useShellActions must be used inside ShellActionsProvider');
  return actions;
}

/** The shell's window open now; a separate context, so opening it does not re-render every action's user. */
export function useShellDialog(): ShellDialog {
  return useContext(ShellDialogContext);
}

/** Subscribes to a slice of ShellStatus (statuses the runtime does not keep). */
export function useShellStatus<T>(selector: (state: ShellStatusState) => T): T {
  return useStore(useShellStatusStore(), selector);
}

function useShellStatusStore(): ShellStatusStore {
  return useShellServices().status;
}

/** The shell's live stream, announcer, feed stores and API client for the screens' components. */
export function useShellServices(): ShellServices {
  const services = useContext(ShellServicesContext);
  if (services === null)
    throw new Error(
      'useShellServices must be used inside ShellActionsProvider',
    );
  return services;
}
