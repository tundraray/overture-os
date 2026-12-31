'use client';

import { useAui } from '@assistant-ui/react';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  adjacentThread,
  describeApiError,
  groupThreads,
  isChatRoute,
  isConversationShown,
  isProjectShown,
  listEntriesOf,
  parseShellRoute,
  startThread,
} from '@overture-os/client';
import { threadPath } from '@overture-os/contracts';

import { useAppPath, useAppPlatform, useLogger } from '../../app-platform';
import { openConversationFind } from '../../conversation-find';
import { leaveThenGo } from '../../documents/leave-guard';
import { focusAfterNewChat, focusShellTarget } from '../../focus';
import { leaveTo } from '../../lib/shell/leave-to';
import { mainItemOf } from '../../lib/shell/main-thread';
import {
  ShellActionsContext,
  type ShellActions,
} from '../../lib/shell/shell-actions';
import {
  ShellServicesContext,
  type ShellServices,
} from '../../lib/shell/shell-services';
import { ModelSearchAnnouncer } from '../../model-list';
import { isMobileViewport } from '../../sidebar';
import { isFinePointer } from '../../use-media-query';
import { selectedPillElement } from '../../workspace-panel';

import { ThreadImportInput } from './history/import-thread';

/** The shell's window open over the screen: the command palette, "Keyboard shortcuts" or the tour. */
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
  const logger = useLogger();
  const platform = useAppPlatform();
  const { navigate } = platform;
  const pathname = useAppPath();
  const aui = useAui();
  const initialPathname = useRef(pathname);
  // "New chat" away from `/` focuses once the route has reached `/`.
  const focusOnRoot = useRef(false);
  const [dialog, setDialog] = useState<ShellDialog>(null);
  // Mounted with the shell, not in the sidebar: the drawer below 768 px is unmounted while closed.
  const importInput = useRef<HTMLInputElement>(null);

  // Cold load of `/`: the composer gets focus only with a fine pointer; `/chat/<id>` is left alone.
  useEffect(() => {
    if (initialPathname.current === '/' && isFinePointer()) {
      focusShellTarget('composer', logger);
    }
  }, [logger]);

  useEffect(() => {
    const pending = focusOnRoot.current;
    focusOnRoot.current = false;
    if (pending && pathname === '/') focusAfterNewChat(logger);
  }, [pathname, logger]);

  const actions = useMemo<ShellActions>(() => {
    /** Whether the address is a chat that is shown: a closed one has neither a panel nor anything to find in. */
    const chatShown = (): boolean => {
      const route = parseShellRoute(pathname);
      const status = services.status.getState();
      if (route.kind === 'project') {
        return isProjectShown(status, route.projectId);
      }
      if (route.kind === 'chat' && route.threadId !== undefined) {
        return isConversationShown(status, route.threadId);
      }

      return isChatRoute(route);
    };

    return {
      // No network: the server thread is created by the first send (initialize), never by "New chat".
      newChat: () =>
        leaveThenGo(services.leaveGuard, () => {
          if (pathname === '/') {
            focusAfterNewChat(logger);
            return;
          }

          focusOnRoot.current = true;
          navigate('/');
        }),
      leaveTo: (address) =>
        leaveTo({ platform, leaveGuard: services.leaveGuard, address }),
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
          const status = services.status.getState();
          const { activityAt, savedLevels } = status;
          const now = new Date();

          const { entries } = listEntriesOf({
            items: threads.threadItems,
            activityAt,
            savedLevels,
            shown: status,
            assistantThreadId:
              services.currentUser.getState().user?.assistant.threadId ?? null,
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
          // A failed page is logged by the runtime and shown by the list; the key then does nothing.
          await aui.threads.loadMore();
          next = neighbour();
        }
        if (next?.kind !== 'open') return;

        const href = threadPath(next.remoteId);

        leaveThenGo(services.leaveGuard, () => {
          navigate(href);
          focusShellTarget('composer', logger);
        });
      },
      selectAdjacentTab: (step) => {
        if (!chatShown()) return;

        services.panel.selectAdjacent(step);

        // The pill's visible name, read once it is drawn — a hidden panel mounts first.
        requestAnimationFrame(() => {
          const name = selectedPillElement()?.textContent?.trim();
          if (name) {
            services.announcer
              .getState()
              .announce('announce.tabSelected', { name });
          }
        });
      },
      reopenClosedTab: () => {
        if (chatShown()) services.panel.reopenClosed();
      },
      importFromFile: () => importInput.current?.click(),
      newChatWith: async (text, tab) => {
        let threadId: string;

        try {
          ({ id: threadId } = await startThread({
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

        navigate(threadPath(threadId));
        focusShellTarget('composer', logger);
      },
      findInConversation: () => {
        if (parseShellRoute(pathname).kind !== 'chat' || !chatShown()) {
          return false;
        }

        const threadId = mainItemOf(aui.threads.getState())?.remoteId;
        if (threadId === undefined) return false;

        openConversationFind(services.conversationFind, threadId);
        return true;
      },
    };
  }, [aui, pathname, platform, navigate, services, logger]);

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
                  navigate(threadPath(threadId)),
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
