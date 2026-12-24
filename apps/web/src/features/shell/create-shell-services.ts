import { createElement } from 'react';
import { AuiConfig, Tools } from '@assistant-ui/react';
import { McpAppSlot } from '@/features/chat/mcp-app/mcp-app-frame';
import type { SignOutBody } from '@overture-os/contracts';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { createStore } from 'zustand/vanilla';
import type {
  Handoff,
  HandoffState,
  ShellServices,
  ThreadFeeds,
} from '@/lib/shell/shell-services';
import {
  createAwaitingCountStore,
  type AwaitingCountStore,
} from '@/features/agents/awaiting-count';
import {
  createNotificationCentreStore,
  type NotificationCentreStore,
} from '@/features/notification-centre/notification-centre-store';
import {
  createAgentListStore,
  type AgentListStore,
} from '@/features/agents/agent-list-store';
import { createFeedModelsRead } from '@/features/account/access-api';
import { createMcpConnectionsStore } from '@/features/account/mcp-connections';
import { authApi } from '@/features/auth/auth-api';
import { createCurrentUserStore } from '@/features/auth/current-user';
import {
  createFeedStore,
  type FeedStore,
} from '@/features/chat/feed/feed-store';
import { statusOf } from '@/features/chat/feed/to-feed';
import { createLeaveGuard } from '@/lib/shell/leave-guard';
import { createEditDrafts } from '@/lib/shell/edit-drafts';
import { libraryApi } from '@/features/library/library-api';
import { createSpendStore } from './spend';
import {
  createLibraryIndex,
  type LibraryIndex,
} from '@/features/library/library-index';
import {
  createAnnouncerStore,
  type AnnouncerState,
  type AnnouncerStore,
} from '@/lib/live/announcer-store';
import {
  createLiveStore,
  type LiveStore,
  type OpenEventSource,
} from '@/lib/live/live-store';
import { createTabRelay } from '@/lib/live/tab-relay';
import { logger } from '@/lib/logger';
import { noteThreadMessageAccepted } from '@/lib/shell/message-accepted';
import {
  createNotificationsStore,
  type NotificationsStore,
} from '@/lib/shell/notifications-store';
import { pushApi } from '@/features/shell/notifications/push-api';
import {
  createSearchStore,
  type SearchStore,
} from '@/features/search/search-store';
import { SHELL_SLOTS } from './shell-slots';
import { createFeedTargetStore } from '@/features/chat/feed/feed-target-store';
import {
  besideTabOf,
  createPanelStore,
  WORKSPACE_ID,
  type PanelStore,
} from '@/lib/shell/panel-store';
import { createComposerSeed } from '@/lib/shell/composer-seed';
import {
  createShellStatusStore,
  type ShellStatusStore,
} from '@/lib/shell/shell-status-store';
import { createThreadListAdapter } from './history/thread-list-adapter';
import {
  createPlacesStore,
  type OperationNotifier,
} from './history/places-store';
import {
  threadsApiClient,
  type ThreadsApiClient,
} from '@/features/chat/threads-api-client';

function createHandoff(): Handoff {
  const store = createStore<HandoffState>()(() => ({ page: null }));

  return Object.assign(store, {
    put: (page: string): void => store.setState({ page }),
    take: (page: string): boolean => {
      const handed = store.getState().page;
      if (handed === null) return false;
      store.setState({ page: null });
      return handed === page;
    },
  });
}

export type CreateShellServicesOptions = {
  /** Opens the live stream; a test passes its own source (jsdom has no `EventSource`). */
  openEventSource?: OpenEventSource;
  /** The page navigation "Sign out" and `navigate` use; a test passes its own (jsdom does not navigate). */
  location?: Pick<Location, 'assign'>;
};

type ThreadNoticeKey = keyof OperationNotifier;

/** A thread operation's notice, translated where the toast renders, so it follows the interface language (KD-5). */
function ThreadOperationNotice({ notice }: { notice: ThreadNoticeKey }) {
  return useTranslations('shell.thread')(notice);
}

const noticeOf = (notice: ThreadNoticeKey) =>
  createElement(ThreadOperationNotice, { notice });

const notify: OperationNotifier = {
  renameFailed: () => {
    toast.error(noticeOf('renameFailed'));
  },
  deleted: () => {
    toast(noticeOf('deleted'));
  },
  deleteFailed: () => {
    toast.error(noticeOf('deleteFailed'));
  },
  pinFailed: () => {
    toast.error(noticeOf('pinFailed'));
  },
  unpinFailed: () => {
    toast.error(noticeOf('unpinFailed'));
  },
  moveFailed: () => {
    toast.error(noticeOf('moveFailed'));
  },
  sectionSaveFailed: () => {
    toast.error(noticeOf('sectionSaveFailed'));
  },
  sectionDeleteFailed: () => {
    toast.error(noticeOf('sectionDeleteFailed'));
  },
  archiveFailed: () => {
    toast.error(noticeOf('archiveFailed'));
  },
};

type ThreadFeedsDeps = {
  api: ThreadsApiClient;
  status: ShellStatusStore;
  live: LiveStore;
  besideLive: LiveStore;
  announcer: AnnouncerStore;
  notifications: NotificationsStore;
  panel: PanelStore;
};

/**
 * A feed store's announcer (feed-widgets UXRD, Accessibility «Объявления»): the beside conversation speaks only while
 * focus is in the panel, so two feeds are never read aloud at once; any other conversation speaks as before.
 */
function feedAnnouncer(
  remoteId: string,
  { announcer, panel }: Pick<ThreadFeedsDeps, 'announcer' | 'panel'>,
): AnnouncerStore {
  const audible = (): boolean =>
    besideTabOf(panel.getState())?.threadId !== remoteId ||
    (document.getElementById(WORKSPACE_ID)?.contains(document.activeElement) ??
      false);
  return createStore<AnnouncerState>()(() => ({
    queue: [],
    announce: (key, values) => {
      if (audible()) announcer.getState().announce(key, values);
    },
  }));
}

/**
 * Each store follows the live streams (design-web.md, KD-2; live-feed design-web.md, KD-1): its root agent's records,
 * its state and its row re-read it, its deletion marks it deleted without a read — from the main stream alone, so
 * nothing happens twice; `ready` and the answer's text parts reach it from either stream, only while that stream
 * watches it, because a `thread:` stream carries the parts of that conversation's root alone (design-beside.md, KD-3).
 */
function createThreadFeeds({
  api,
  status,
  live,
  besideLive,
  announcer,
  notifications,
  panel,
}: ThreadFeedsDeps): ThreadFeeds {
  const feeds = new Map<string, { store: FeedStore; release: () => void }>();
  const agentFeeds = new Map<string, FeedStore>();
  const streams = [live, besideLive];
  const watches = (stream: LiveStore, remoteId: string): boolean =>
    stream.getState().target === `thread:${remoteId}`;

  return {
    forThread: (remoteId, itemId = remoteId) => {
      const known = feeds.get(remoteId);
      if (known !== undefined) return known.store;
      const store = createFeedStore({
        source: { kind: 'thread', threadId: remoteId },
        api,
        status,
        announcer: feedAnnouncer(remoteId, { announcer, panel }),
        logger,
        onActivity: () =>
          noteThreadMessageAccepted({ status, notifications }, itemId),
      });
      const unsubscribers = [
        // The root agent's id is the conversation's, so `agentId` keeps the records of its own answer alone.
        live.onChange(
          {
            kinds: ['entries', 'state', 'summary', 'deleted'],
            threadId: remoteId,
            agentId: remoteId,
          },
          (change) => {
            if (change.kind === 'deleted')
              status.getState().setHistory(remoteId, 'deleted');
            else void store.load();
          },
        ),
        ...streams.flatMap((stream) => [
          stream.onReady(() => {
            // Created in this tab and not read yet: the conversation is on the server only from its first message,
            // and the accepted send reads the feed. A read now would be 404 and show "Not found".
            const { loaded, view } = store.getState();
            if (watches(stream, remoteId) && !(loaded && view === null))
              void store.load();
          }),
          stream.onDelta((delta) => {
            if (watches(stream, remoteId)) store.applyDelta(delta);
          }),
        ]),
      ];
      feeds.set(remoteId, {
        store,
        release: () => {
          for (const unsubscribe of unsubscribers) unsubscribe();
          store.dispose();
        },
      });
      // A conversation created in this tab (`initialize()` marked it ready) exists on the server only from its
      // first message: a read before that would be 404. The accepted send reads the feed.
      if (status.getState().history[remoteId] !== 'ready') void store.load();
      return store;
    },
    showAgent: (agentId, store) => {
      agentFeeds.set(agentId, store);
      return () => void agentFeeds.delete(agentId);
    },
    isAnswering: (target) => {
      if (target === null) return false;
      const id = target.slice(target.indexOf(':') + 1);
      const store = target.startsWith('thread:')
        ? feeds.get(id)?.store
        : agentFeeds.get(id);
      return (
        store !== undefined && statusOf(store.getState().view) === 'working'
      );
    },
    forget: (remoteId) => {
      feeds.get(remoteId)?.release();
      feeds.delete(remoteId);
    },
  };
}

/**
 * The sign-out body with this browser's push endpoint, so the server deletes its subscription (attention-push KD-7);
 * none without a subscription. Signing out matters more than the subscription: a browser error goes to the log and
 * the sign-out goes on without a body.
 */
async function signOutBody(
  notifications: NotificationsStore,
): Promise<SignOutBody | undefined> {
  try {
    const pushEndpoint = await notifications.endpoint();
    return pushEndpoint === null ? undefined : { pushEndpoint };
  } catch (error) {
    logger.error('sign-out: reading the push endpoint failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return undefined;
  }
}

/** Builds the shell's dependencies once per provider mount: wiring, no React state. */
export function createShellServices({
  openEventSource,
  location,
}: CreateShellServicesOptions = {}): ShellServices {
  const apiClient = threadsApiClient;
  const notifications = createNotificationsStore({ logger, push: pushApi });
  const currentUser = createCurrentUserStore({
    read: authApi.me,
    endSession: async () => authApi.signOut(await signOutBody(notifications)),
    location,
    logger,
  });
  const status = createShellStatusStore();
  const announcer = createAnnouncerStore();
  const live = createLiveStore({
    openEventSource,
    announcer,
    logger,
    relay: createTabRelay({ currentUser, logger }),
    isAnswering: (target) => feeds.isAnswering(target),
  });
  const besideLive = createLiveStore({
    openEventSource,
    announcer: createAnnouncerStore(),
    logger,
  });
  const panel = createPanelStore({ logger });
  const feeds = createThreadFeeds({
    api: apiClient,
    status,
    live,
    besideLive,
    announcer,
    notifications,
    panel,
  });
  const places = createPlacesStore({
    api: apiClient,
    notify: (notice) => notify[notice](),
    logger,
    status,
    feeds,
  });
  const listAdapter = createThreadListAdapter({
    api: apiClient,
    status,
    live,
    places,
  });
  let agentList: AgentListStore | undefined;
  let awaitingCount: AwaitingCountStore | undefined;
  let notificationCentre: NotificationCentreStore | undefined;
  let libraryIndex: LibraryIndex | undefined;
  let search: SearchStore | undefined;
  let archiveSearch: SearchStore | undefined;
  let paletteSearch: SearchStore | undefined;
  let conversationFind: SearchStore | undefined;
  const feedTargets = createFeedTargetStore();
  const leaveGuard = createLeaveGuard();

  return {
    apiClient,
    status,
    live,
    besideLive,
    announcer,
    feeds,
    currentUser,
    notifications,
    get agentList() {
      agentList ??= createAgentListStore({ api: apiClient, live, logger });
      return agentList;
    },
    get awaitingCount() {
      awaitingCount ??= createAwaitingCountStore({
        api: apiClient,
        live,
        logger,
      });
      return awaitingCount;
    },
    get notificationCentre() {
      notificationCentre ??= createNotificationCentreStore({
        api: apiClient,
        live,
        logger,
      });
      return notificationCentre;
    },
    get libraryIndex() {
      libraryIndex ??= createLibraryIndex({ read: libraryApi.list, logger });
      return libraryIndex;
    },
    get search() {
      search ??= createSearchStore({ api: apiClient, feedTargets, logger });
      return search;
    },
    get archiveSearch() {
      archiveSearch ??= createSearchStore({
        api: apiClient,
        feedTargets,
        logger,
        archived: true,
      });
      return archiveSearch;
    },
    get paletteSearch() {
      paletteSearch ??= createSearchStore({
        api: apiClient,
        feedTargets,
        logger,
      });
      return paletteSearch;
    },
    get conversationFind() {
      conversationFind ??= createSearchStore({
        api: apiClient,
        feedTargets,
        logger,
      });
      return conversationFind;
    },
    feedTargets,
    composerSeed: createComposerSeed({ currentUser, logger }),
    createdHandoff: createHandoff(),
    agentFocus: createHandoff(),
    mcpConnections: createMcpConnectionsStore({ live, logger }),
    spend: createSpendStore({ api: apiClient, logger }),
    feedModels: createFeedModelsRead(),
    leaveGuard,
    editDrafts: createEditDrafts({ leaveGuard }),
    panel,
    places,
    listAdapter,
    // Every feed's runtime renders tool calls by the registry's records (feed-widgets KD-1), and an MCP call with a
    // widget and no record by the MCP App slot (chat-forms KD-5).
    auiConfig: AuiConfig({
      tools: Tools({ toolkit: SHELL_SLOTS.feedTools, mcpApp: McpAppSlot() }),
    }),
    // `window` is read at the call: the services are also built during server rendering.
    navigate: (url) => (location ?? window.location).assign(url),
    slots: SHELL_SLOTS,
  };
}
