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
import {
  focusAfterNewChat,
  focusShellTarget,
  isFinePointer,
} from '@/lib/focus';
import { isMobileViewport, ModelSearchAnnouncer } from '@overture-os/ui';
import { startWebThread } from '@/features/chat/start-thread';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { mainItemOf } from '@/lib/shell/main-thread';
import { leaveThenGo } from '@/lib/shell/leave-guard';
import { groupThreads } from '@overture-os/client';
import { adjacentThread } from '@/features/shell/history/group-threads';
import { listEntriesOf } from '@/features/shell/history/list-entries';
import { ThreadImportInput } from '@/features/shell/history/import-thread';
import { selectedPillElement } from '@/features/shell/workspace/workspace-panel';
import { parseShellRoute, threadPath } from '@/lib/shell-route';
import {
  ShellActionsContext,
  type ShellActions,
} from '@/lib/shell/shell-actions';
import {
  ShellServicesContext,
  type ShellServices,
} from '@/lib/shell/shell-services';

/** The shell's window open over the screen: the command palette, "Keyboard shortcuts" or the tour (KD-6). */
export type ShellDialog = 'palette' | 'shortcuts' | 'tour' | null;

const ShellDialogContext = createContext<ShellDialog>(null);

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
      openTour: () => setDialog('tour'),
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
        services.panel.selectAdjacent(step);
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
      newChatWith: async (text, tab) => {
        let threadId: string;
        try {
          ({ id: threadId } = await startWebThread({
            api: services.apiClient,
            status: services.status,
            live: services.live,
          }));
        } catch (error) {
          logger.error('[web-shell] thread create failed', {
            where: 'new_chat_with',
            ...describeApiError(error),
          });
          throw error;
        }
        // A refused message leaves the conversation (logged by the store).
        await services.feeds.forThread(threadId).send(text, { quiet: true });
        if (isMobileViewport()) services.panel.openHidden(threadId, tab);
        else services.panel.open(threadId, tab);
        router.push(threadPath(threadId));
        focusShellTarget('composer');
      },
      findInConversation: () => {
        if (parseShellRoute(pathname).kind !== 'chat') return false;
        const threadId = mainItemOf(aui.threads.getState())?.remoteId;
        if (threadId === undefined) return false;
        const find = services.conversationFind;
        // An open bar keeps its text, a closed one opens. The field is focused after the next paint, as every shell
        // target: a window the command came from (the palette) returns focus on closing and would take it back.
        if (find.getState().threadId !== threadId) find.scope(threadId);
        focusShellTarget('conversation-find');
        return true;
      },
    }),
    [aui, pathname, router, services],
  );

  return (
    <ShellServicesContext.Provider value={services}>
      <ModelSearchAnnouncer
        value={(count) =>
          services.announcer
            .getState()
            .announce(
              count > 0 ? 'announce.modelsFound' : 'announce.modelsNotFound',
              count > 0 ? { count } : undefined,
            )
        }
      >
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
      </ModelSearchAnnouncer>
    </ShellServicesContext.Provider>
  );
}

/** The shell's window open now; a separate context, so opening it does not re-render every action's user. */
export function useShellDialog(): ShellDialog {
  return useContext(ShellDialogContext);
}
