import { createElement } from 'react';
import { AuiConfig } from '@assistant-ui/react';
import type { SignOutBody } from '@overture-os/contracts';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  createAwaitingCountStore,
  type AwaitingCountStore,
} from '@/features/agents/awaiting-count';
import {
  createAgentListStore,
  type AgentListStore,
} from '@/features/agents/agent-list-store';
import { authApi } from '@/features/auth/auth-api';
import {
  createCurrentUserStore,
  type CurrentUserStore,
} from '@/features/auth/current-user';
import {
  createFeedStore,
  type FeedStore,
} from '@/features/chat/feed/feed-store';
import {
  createLeaveGuard,
  type LeaveGuard,
} from '@/features/shell/leave-guard';
import {
  createEditDrafts,
  type EditDrafts,
} from '@/features/shell/edit-drafts';
import { libraryApi } from '@/features/library/library-api';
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
} from '@/features/shell/notifications/notifications-store';
import { pushApi } from '@/features/shell/notifications/push-api';
import {
  createSearchStore,
  type SearchStore,
} from '@/features/search/search-store';
import {
  createFeedTargetStore,
  type FeedTargetStore,
} from '@/features/search/feed-target-store';
import {
  createPanelStore,
  type PanelStore,
} from '@/features/shell/workspace/panel-store';
import {
  createComposerSeed,
  type ComposerSeed,
} from '@/features/chat/composer-seed';
import {
  createShellStatusStore,
  type ShellStatusStore,
} from './shell-status-store';
import {
  createThreadListAdapter,
  type OperationNotifier,
} from './history/thread-list-adapter';
import { createPlacesStore, type PlacesStore } from './history/places-store';
import {
  threadsApiClient,
  type ThreadsApiClient,
} from '@/features/chat/threads-api-client';

/** One feed store per conversation opened in this tab. */
type CreatedHandoffState = { page: string | null };

/**
 * The editor page of a record just created (design-web.md, KD-6): the create answers on the «new» address, and
 * the record's own address mounts a new editor, which opens "Saved". It lives in the tab's memory only, so a
 * reload drops it.
 */
type CreatedHandoff = StoreApi<CreatedHandoffState> & {
  /** Replaces any earlier handoff. */
  put: (page: string) => void;
  /** Whether the handoff is for `page`, once. A handoff to another page is dropped too: that page was left. */
  take: (page: string) => boolean;
};

function createCreatedHandoff(): CreatedHandoff {
  const store = createStore<CreatedHandoffState>()(() => ({ page: null }));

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

export type ThreadFeeds = {
  /**
   * The conversation's store, created and loaded on first use. `itemId` is the thread list item the
   * store lifts in the list when a message is accepted; it defaults to `remoteId`, which is the id of
   * every item loaded from the list.
   */
  forThread: (remoteId: string, itemId?: string) => FeedStore;
  /** The conversation was deleted: its store stops reading and is dropped. */
  forget: (remoteId: string) => void;
};

export type ShellServices = {
  apiClient: ThreadsApiClient;
  status: ShellStatusStore;
  live: LiveStore;
  announcer: AnnouncerStore;
  feeds: ThreadFeeds;
  /** The signed-in employee, read once per shell mount by the user block. */
  currentUser: CurrentUserStore;
  /** Browser notification permission and the offer LF-03 (live-feed KD-5). */
  notifications: NotificationsStore;
  /** The "Agents" screen's store, one per shell; created on first read, so pages and expansion outlive a visit. */
  readonly agentList: AgentListStore;
  /** Decisions waiting for the employee (attention-push KD-4); created on first read, followed by `AttentionIcon`. */
  readonly awaitingCount: AwaitingCountStore;
  /** Live data of library records (KD-2); created on first read, so a visit without records reads nothing. */
  readonly libraryIndex: LibraryIndex;
  /** The conversation search (conversation-search KD-7); created on first read, outlives navigation and the drawer. */
  readonly search: SearchStore;
  /** The archive screen's search, only in the archive (history-organisation KD-5); created on first read. */
  readonly archiveSearch: SearchStore;
  /** The command palette's search of conversations, archived ones included (KD-5); created on first read. */
  readonly paletteSearch: SearchStore;
  /** The place a feed scrolls to and marks: search, a message link and the outline set it (history-organisation KD-3). */
  feedTargets: FeedTargetStore;
  /** Chip and template text carried to a conversation's composer (KD-5), and each field saved (composer-context KD-1). */
  composerSeed: ComposerSeed;
  /** The editor page of a record just created (KD-6). */
  createdHandoff: CreatedHandoff;
  /** Unsaved changes on screen, asked about before every navigation (KD-4). */
  leaveGuard: LeaveGuard;
  /** Unsaved edits of documents by their panel tab's key, held in `leaveGuard` while changed (document-coediting KD-1). */
  editDrafts: EditDrafts;
  /** The panel's tabs of the conversation on screen, saved per conversation (feed-widgets KD-2, KD-3). */
  panel: PanelStore;
  /** The pinned ones and the sections of the conversation list, and their actions (history-organisation KD-1). */
  places: PlacesStore;
  listAdapter: ReturnType<typeof createThreadListAdapter>;
  auiConfig: AuiConfig;
  /** Loads `url` in the whole tab (a page outside the shell, an OAuth connect redirect). */
  navigate: (url: string) => void;
};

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
    notify: (failure) => notify[failure](),
    logger,
  });
  const listAdapter = createThreadListAdapter({
    api: apiClient,
    status,
    notify,
    places,
    feeds,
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
    createdHandoff: createCreatedHandoff(),
    leaveGuard,
    editDrafts: createEditDrafts({ leaveGuard }),
    panel: createPanelStore({ logger }),
    places,
    listAdapter,
    auiConfig: AuiConfig({}),
    // `window` is read at the call: the services are also built during server rendering.
    navigate: (url) => (location ?? window.location).assign(url),
  };
}
