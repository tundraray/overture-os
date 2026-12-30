'use client';

import {
  createAwaitingCountStore,
  type AwaitingCountStore,
  createThreadFeed,
  sourceOfKey,
  type SearchStore,
  besideTabOf,
  createPanelStore,
  followProjects,
  isFocusInPanel,
  type PanelStore,
  createLiveStore,
  type LiveStore,
  type OpenEventSource,
  createTabRelay,
  type TabRelay,
  describeApiError,
  threadsApiClient,
  type ThreadsApiClient,
  createNotificationCentreStore,
  type NotificationCentreStore,
  createMcpConnectionsStore,
  createCurrentUserStore,
  type CurrentUserStore,
  createFeedStore,
  type FeedStore,
  launchNodesOf,
  statusOf,
  createSpendStore,
  createListIndex,
  type ListIndex,
  createSearchStore,
  createFeedTargetStore,
  createComposerSeed,
  type ComposerSeed,
  returnMessage,
  createShellStatusStore,
  type ShellStatusStore,
  createThreadListAdapter,
  createPlacesStore,
  type OperationNotifier,
  createFeedModelsRead,
  userApi,
  libraryApi,
  projectsApi,
} from '@overture-os/client';
import type { Project, RecordSummary } from '@overture-os/contracts';
import { createElement } from 'react';
import { AuiConfig, Tools } from '@assistant-ui/react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { createStore } from 'zustand/vanilla';
import { createLeaveGuard } from '../../documents/leave-guard';
import { createEditDrafts } from '../../documents/edit-drafts';
import {
  announcerWhile,
  createAnnouncerStore,
  type AnnouncerStore,
} from '../../announcer-store';
import type {
  Handoff,
  HandoffState,
  ShellServices,
  ThreadFeeds,
} from '../../lib/shell/shell-services';
import type { NotificationsStore } from '../../lib/shell/notifications';
import { McpAppSlot } from '../chat/mcp-app/mcp-app-frame';
import type { AppLogger } from '../../app-platform';
import { noteThreadMessageAccepted } from '../../lib/shell/message-accepted';
import type { ShellSections } from '../../lib/shell/shell-slots';
import { createShellSlots } from './shell-slots';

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
  /** The page navigation `navigate` uses; a test passes its own (jsdom does not navigate). */
  location?: Pick<Location, 'assign'>;
  /** Decides whether both live streams stay open while the page is hidden; by default the tab relay does for the main one. */
  relay?: TabRelay;
  logger: AppLogger;
  /** The app's notifications: its permission and the offer. */
  notifications: NotificationsStore;
  /** The sections' views the shell renders. */
  sections: ShellSections;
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
  currentUser: CurrentUserStore;
  status: ShellStatusStore;
  live: LiveStore;
  besideLive: LiveStore;
  announcer: AnnouncerStore;
  notifications: NotificationsStore;
  panel: PanelStore;
  composerSeed: ComposerSeed;
  /** The project a conversation was started in here. */
  projectOf: (remoteId: string) => string | null;
  logger: AppLogger;
};

/**
 * A feed store's announcer (feed-widgets UXRD, Accessibility «Объявления»): the beside conversation speaks only while
 * focus is in the panel, so two feeds are never read aloud at once; any other conversation speaks as before.
 */
function feedAnnouncer(
  remoteId: string,
  { announcer, panel }: Pick<ThreadFeedsDeps, 'announcer' | 'panel'>,
): AnnouncerStore {
  return announcerWhile(
    announcer,
    () =>
      besideTabOf(panel.getState())?.threadId !== remoteId || isFocusInPanel(),
  );
}

/**
 * Each store follows the live streams (design-web.md, KD-2; live-feed design-web.md, KD-1): its root agent's records,
 * its state and its row re-read it, its deletion marks it deleted without a read — from the main stream alone, so
 * nothing happens twice; `ready` and the answer's text parts reach it from either stream, only while that stream
 * watches it, because a `thread:` stream carries the parts of that conversation's root alone (design-beside.md, KD-3).
 */
function createThreadFeeds({
  api,
  currentUser,
  status,
  live,
  besideLive,
  announcer,
  notifications,
  panel,
  composerSeed,
  projectOf,
  logger,
}: ThreadFeedsDeps): ThreadFeeds {
  const feeds = new Map<string, { store: FeedStore; release: () => void }>();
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
        onNotSent: (message) => returnMessage(composerSeed, remoteId, message),
        projectId: () => projectOf(remoteId) ?? undefined,
        isAssistant: currentUser.isAssistant,
      });
      const receive = createThreadFeed(remoteId, {
        hasHistory() {
          const { loaded, view } = store.getState();
          // The assistant's empty conversation may have begun on another device while the stream was down.
          return (
            !loaded ||
            view !== null ||
            currentUser.getState().user?.assistant.threadId === remoteId
          );
        },
        load: store.load,
        deleted: () => status.getState().setHistory(remoteId, 'deleted'),
        applyDelta: store.applyDelta,
      });
      const unsubscribers = [
        live.onChange(
          {
            kinds: ['entries', 'state', 'summary', 'deleted'],
            threadId: remoteId,
          },
          (data) => receive({ type: 'change', data }),
        ),
        ...streams.flatMap((stream) => [
          stream.onReady(() => {
            if (watches(stream, remoteId)) receive({ type: 'ready', data: {} });
          }),
          stream.onDelta((data) => {
            if (watches(stream, remoteId)) receive({ type: 'delta', data });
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
    known: (remoteId) => feeds.get(remoteId)?.store,
    isAnswering: (target) => {
      if (target === null) return false;
      const source = sourceOfKey(target);
      if (source.kind === 'thread')
        return (
          statusOf(
            feeds.get(source.threadId)?.store.getState().view ?? null,
          ) === 'working'
        );
      return [...feeds.values()].some(
        ({ store }) =>
          launchNodesOf(store.getState().view?.children ?? [], [
            source.agentId,
          ])[0]?.status === 'working',
      );
    },
    forget: (remoteId) => {
      feeds.get(remoteId)?.release();
      feeds.delete(remoteId);
    },
  };
}

/** Builds the shell's dependencies once per provider mount: wiring, no React state. */
export function createShellServices({
  openEventSource,
  location,
  relay,
  logger,
  notifications,
  sections,
}: CreateShellServicesOptions): ShellServices {
  const apiClient = threadsApiClient;
  const currentUser = createCurrentUserStore({
    read: userApi.me,
    logger,
  });
  const status = createShellStatusStore();
  const announcer = createAnnouncerStore();
  const live = createLiveStore({
    openEventSource,
    announcer,
    logger,
    relay: relay ?? createTabRelay({ currentUser, logger }),
    isAnswering: (target) => feeds.isAnswering(target),
  });
  const besideLive = createLiveStore({
    openEventSource,
    announcer: createAnnouncerStore(),
    logger,
    relay,
    isAnswering: (target) => feeds.isAnswering(target),
  });
  const panel = createPanelStore({
    logger,
    storage: () => window.localStorage,
    currentUser,
  });
  const composerSeed = createComposerSeed({ currentUser, logger });
  const feeds = createThreadFeeds({
    api: apiClient,
    currentUser,
    status,
    live,
    besideLive,
    announcer,
    notifications,
    panel,
    composerSeed,
    projectOf: (remoteId) =>
      listAdapter.createdCustom(remoteId)?.projectId ?? null,
    logger,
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
    logger,
    status,
    live,
    places,
    isAssistant: currentUser.isAssistant,
  });
  let awaitingCount: AwaitingCountStore | undefined;
  let notificationCentre: NotificationCentreStore | undefined;
  let libraryIndex: ListIndex<RecordSummary> | undefined;
  let projects: ListIndex<Project> | undefined;
  let search: SearchStore | undefined;
  let archiveSearch: SearchStore | undefined;
  let paletteSearch: SearchStore | undefined;
  let conversationFind: SearchStore | undefined;
  const feedTargets = createFeedTargetStore();
  const leaveGuard = createLeaveGuard();
  const slots = createShellSlots(sections);

  return {
    apiClient,
    status,
    live,
    besideLive,
    announcer,
    feeds,
    currentUser,
    notifications,
    get awaitingCount() {
      awaitingCount ??= createAwaitingCountStore({
        api: apiClient,
        subscribe: (read) => {
          const stopChanges = live.onChange(
            { kinds: ['state', 'deleted'] },
            read,
          );
          const stopReady = live.onReady(read);
          return () => {
            stopChanges();
            stopReady();
          };
        },
        onError: (error) =>
          logger.warn('awaiting count read failed', describeApiError(error)),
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
      libraryIndex ??= createListIndex({
        read: libraryApi.list,
        label: 'library',
        logger,
      });
      return libraryIndex;
    },
    get projects() {
      if (projects === undefined) {
        projects = createListIndex({
          read: projectsApi.list,
          label: 'projects',
          logger,
        });
        live.onReady(projects.refresh);
        followProjects({ projects, status, feedOf: feeds.known });
      }
      return projects;
    },
    get search() {
      search ??= createSearchStore({
        api: apiClient,
        feedTargets,
        panel,
        logger,
      });
      return search;
    },
    get archiveSearch() {
      archiveSearch ??= createSearchStore({
        api: apiClient,
        feedTargets,
        panel,
        logger,
        archived: true,
      });
      return archiveSearch;
    },
    get paletteSearch() {
      paletteSearch ??= createSearchStore({
        api: apiClient,
        feedTargets,
        panel,
        logger,
      });
      return paletteSearch;
    },
    get conversationFind() {
      conversationFind ??= createSearchStore({
        api: apiClient,
        feedTargets,
        panel,
        logger,
      });
      return conversationFind;
    },
    feedTargets,
    composerSeed,
    createdHandoff: createHandoff(),
    mcpConnections: createMcpConnectionsStore({ live, logger }),
    spend: createSpendStore({ api: apiClient, logger }),
    feedModels: createFeedModelsRead(),
    leaveGuard,
    editDrafts: createEditDrafts({ leaveGuard, logger }),
    panel,
    places,
    listAdapter,
    // Every feed's runtime renders tool calls by the registry's records (feed-widgets KD-1), and an MCP call with a
    // widget and no record by the MCP App slot (chat-forms KD-5).
    auiConfig: AuiConfig({
      tools: Tools({ toolkit: slots.feedTools, mcpApp: McpAppSlot() }),
    }),
    // `window` is read at the call: the services are also built during server rendering.
    navigate: (url) => (location ?? window.location).assign(url),
    slots,
  };
}
