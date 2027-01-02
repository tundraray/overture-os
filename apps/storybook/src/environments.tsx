import {
  PathnameContext,
  SearchParamsContext,
} from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';

import { parseShellRoute, type PanelTab } from '@overture-os/client';
import { threadPath } from '@overture-os/contracts';
import {
  AppPlatformContext,
  useAppPlatform,
  type AppPlatform,
} from '@overture-os/ui';

import { WebChatShell } from '@/features/shell/web-chat-shell';
import { savePanelTab } from '@/test/panel';
import { pageColumn } from '@ui/elements/page-column';
import { SidebarProvider } from '@ui/elements/sidebar';
import { FeedProvider } from '@ui/features/chat/feed/feed-context';
import { FeedTray } from '@ui/features/chat/thread/feed-tray.aui';
import { ChatRuntimeProvider } from '@ui/features/shell/chat-runtime-provider';
import { ChatShell } from '@ui/features/shell/chat-shell';
import { MainView } from '@ui/features/shell/main-view';
import { useChatTasks } from '@ui/features/shell/workspace/schema-panel';
import { useShellServices } from '@ui/lib/shell';
import { ChatTasksContext } from '@ui/lib/shell/chat-tasks';
import { useConversationFeed } from '@ui/lib/shell/main-view-state';
import { createTestShellServices } from '@ui/testing/shell-services';

/** Changes some of the app's platform for the story inside, such as the folders and CLIs of a computer. */
export function Platform({
  children,
  ...overrides
}: Partial<AppPlatform> & { children: ReactNode }) {
  const platform = { ...useAppPlatform(), ...overrides };
  return <AppPlatformContext value={platform}>{children}</AppPlatformContext>;
}

/** Reads the signed-in user, as the sidebar of the app does, and shows `children` once the user is known. */
export function SignedIn({ children }: { children: ReactNode }) {
  const { currentUser } = useShellServices();
  const known = useStore(currentUser, ({ user }) => user !== null);
  useEffect(() => currentUser.load(), [currentUser]);
  return known && children;
}

/** Reads the library, as the screens that name its records do. */
export function LibraryRead() {
  const { libraryIndex } = useShellServices();
  useEffect(() => void libraryIndex.refresh(), [libraryIndex]);
  return null;
}

/** A part of the shell without its frame: the signed-in user, the services, the actions, the conversation list and the live stream. */
export function InShell({
  path = '/',
  children,
}: {
  path?: string;
  children: ReactNode;
}) {
  const { cliOnComputer } = useAppPlatform();
  const [services] = useState(() => createTestShellServices(cliOnComputer));
  return (
    <Platform usePath={() => path} address={() => path}>
      <SidebarProvider className="contents">
        <ChatRuntimeProvider services={services}>
          <SignedIn>{children}</SignedIn>
        </ChatRuntimeProvider>
      </SidebarProvider>
    </Platform>
  );
}

function OpenFeed({ children }: { children: ReactNode }) {
  const feed = useConversationFeed();
  const chatTasks = useChatTasks(feed);
  return (
    <ChatTasksContext value={chatTasks}>
      <FeedProvider feed={feed}>{children}</FeedProvider>
    </ChatTasksContext>
  );
}

type InConversationProps = {
  /** Left out — a new chat. */
  threadId?: string;
  children: ReactNode;
};

/** A part that reads the open conversation, such as a tab of its side panel. */
export const InConversation = ({ threadId, children }: InConversationProps) => (
  <InShell path={threadId === undefined ? '/' : threadPath(threadId)}>
    <OpenFeed>{children}</OpenFeed>
  </InShell>
);

type ConversationProps = Omit<InConversationProps, 'children'>;

/** The feed and the message field of a conversation at the full height of the page. */
export const Conversation = ({ threadId }: ConversationProps) => (
  <InConversation threadId={threadId}>
    <div className="h-dvh">
      <MainView />
    </div>
  </InConversation>
);

/** What stands above the message field of a conversation: its waiting cards in their stack, the queue and the agents. */
export const WaitingCards = ({ threadId }: Required<ConversationProps>) => (
  <InConversation threadId={threadId}>
    <div className={pageColumn('narrow')}>
      <FeedTray />
    </div>
  </InConversation>
);

/** The window of Desktop on a conversation, whose server is lost once the conversation is read. */
export function LostServer({
  threadId,
  tab,
}: {
  threadId: string;
  tab?: PanelTab;
}) {
  const { cliOnComputer } = useAppPlatform();
  const [lost, setLost] = useState(false);

  const [services] = useState(() => {
    if (tab !== undefined) savePanelTab(threadId, tab);

    return createTestShellServices(cliOnComputer);
  });

  useEffect(() => {
    const check = () => {
      const beside = tab?.kind === 'beside' ? [tab.threadId] : [];

      setLost(
        [threadId, ...beside].every(
          (id) => services.feeds.known(id)?.getState().view != null,
        ),
      );
    };

    const timer = setInterval(check, 200);
    return () => clearInterval(timer);
  }, [services, tab, threadId]);

  const path = threadPath(threadId);
  return (
    <Platform usePath={() => path} address={() => path} waitsForServer={lost}>
      <SidebarProvider>
        <ChatShell services={services} />
      </SidebarProvider>
    </Platform>
  );
}

/**
 * The whole Web app at an address, its query included, with the header of the page; `tab` is open in the side panel of
 * the conversation at that address.
 */
export function WebShell({ path, tab }: { path: string; tab?: PanelTab }) {
  const { pathname, searchParams } = new URL(path, location.origin);

  // The panel reads its saved tabs when the shell mounts.
  useState(() => {
    const route = parseShellRoute(pathname);
    if (tab !== undefined && route.kind === 'chat' && route.threadId) {
      savePanelTab(route.threadId, tab);
    }
  });

  return (
    <PathnameContext value={pathname}>
      <SearchParamsContext value={searchParams}>
        <WebChatShell defaultSidebarOpen defaultSidebarWidth={320}>
          {null}
        </WebChatShell>
      </SearchParamsContext>
    </PathnameContext>
  );
}
