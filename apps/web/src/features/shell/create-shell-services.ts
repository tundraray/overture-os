import { createElement } from 'react';
import { AuiConfig } from '@assistant-ui/react';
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
  type AnnouncerStore,
} from '@/lib/live/announcer-store';
import {
  createLiveStore,
  type LiveStore,
  type OpenEventSource,
} from '@/lib/live/live-store';
import { logger } from '@/lib/logger';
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
import { createPanelStore } from '@/lib/shell/panel-store';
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
  announcer: AnnouncerStore;
  notifications: NotificationsStore;
};

/**
 * Each store follows the live stream (design-web.md, KD-2; live-feed design-web.md, KD-1): its root agent's records,
 * its state and its row re-read it, its deletion marks it deleted without a read; `ready` and the answer's text parts reach it only while the stream watches it,
 * because a `thread:` stream carries the parts of that conversation's root alone.
 */
function createThreadFeeds({
  api,
  status,
  live,
  announcer,
  notifications,
}: ThreadFeedsDeps): ThreadFeeds {
  const feeds = new Map<string, { store: FeedStore; release: () => void }>();
  const watches = (remoteId: string): boolean =>
    live.getState().target === `thread:${remoteId}`;

  return {
    forThread: (remoteId, itemId = remoteId) => {
      const known = feeds.get(remoteId);
      if (known !== undefined) return known.store;
      const store = createFeedStore({
        source: { kind: 'thread', threadId: remoteId },
        api,
        status,
        announcer,
        logger,
        // An accepted message starts an agent's work: the moment the offer LF-03 may appear (live-feed KD-5).
        onActivity: () => {
          status.getState().bumpActivity(itemId, Date.now());
          notifications.noteMessageAccepted();
        },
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
        live.onReady(() => {
          // Created in this tab and not read yet: the conversation is on the server only from its first message,
          // and the accepted send reads the feed. A read now would be 404 and show "Not found".
          const { loaded, view } = store.getState();
          if (watches(remoteId) && !(loaded && view === null))
            void store.load();
        }),
        live.onDelta((delta) => {
          if (watches(remoteId)) store.applyDelta(delta);
        }),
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
  const live = createLiveStore({ openEventSource, announcer, logger });
  const feeds = createThreadFeeds({
    api: apiClient,
    status,
    live,
    announcer,
    notifications,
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
    places,
  });
  let agentList: AgentListStore | undefined;
  let awaitingCount: AwaitingCountStore | undefined;
  let libraryIndex: LibraryIndex | undefined;
  let search: SearchStore | undefined;
  let archiveSearch: SearchStore | undefined;
  let paletteSearch: SearchStore | undefined;
  const feedTargets = createFeedTargetStore();
  const leaveGuard = createLeaveGuard();

  return {
    apiClient,
    status,
    live,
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
    feedTargets,
    composerSeed: createComposerSeed({ currentUser, logger }),
    createdHandoff: createHandoff(),
    agentFocus: createHandoff(),
    mcpConnections: createMcpConnectionsStore(),
    spend: createSpendStore({ api: apiClient, logger }),
    feedModels: createFeedModelsRead(),
    leaveGuard,
    editDrafts: createEditDrafts({ leaveGuard }),
    panel: createPanelStore({ logger }),
    places,
    listAdapter,
    auiConfig: AuiConfig({}),
    // `window` is read at the call: the services are also built during server rendering.
    navigate: (url) => (location ?? window.location).assign(url),
    slots: SHELL_SLOTS,
  };
}
