'use client';

import type { AuiConfig } from '@assistant-ui/react';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { StoreApi } from 'zustand/vanilla';

import type {
  AccessState,
  AwaitingCountStore,
  ComposerSeed,
  createThreadListAdapter,
  CurrentUserStore,
  FeedStore,
  FeedTargetStore,
  ListIndex,
  LiveStore,
  LiveTarget,
  McpConnectionsStore,
  NotificationCentreStore,
  PanelStore,
  PlacesStore,
  SearchStore,
  ShellStatusState,
  ShellStatusStore,
  SpendStore,
  ThreadsApiClient,
} from '@overture-os/client';
import type { MyModels, Project, RecordSummary } from '@overture-os/contracts';

import type { AnnouncerStore } from '../../announcer-store';
import type { EditDrafts } from '../../documents/edit-drafts';
import type { LeaveGuard } from '../../documents/leave-guard';

import type { NotificationsStore } from './notifications';
import type { ShellSlots } from './shell-slots';

export type HandoffState = { page: string | null };

/**
 * A one-time note from a page that is left to the page it opens, by the opened page's key. It lives in the tab's
 * memory only, so a reload drops it.
 */
export type Handoff = StoreApi<HandoffState> & {
  /** Replaces any earlier handoff. */
  put: (page: string) => void;
  /** Whether the handoff is for `page`, once. A handoff to another page is dropped too: that page was left. */
  take: (page: string) => boolean;
};

export type ThreadFeeds = {
  /**
   * The conversation's store, created and loaded on first use. `itemId` is the thread list item the
   * store lifts in the list when a message is accepted; it defaults to `remoteId`, which is the id of
   * every item loaded from the list.
   */
  forThread: (remoteId: string, itemId?: string) => FeedStore;
  /** Whether the agent the stream watches — a conversation's root or a sub-agent in its tree — works now. */
  isAnswering: (target: LiveTarget | null) => boolean;
  /** The conversation's store, if it was opened here; reads nothing. */
  known: (remoteId: string) => FeedStore | undefined;
  /** The conversation was deleted: its store stops reading and is dropped. */
  forget: (remoteId: string) => void;
};

export type ShellServices = {
  apiClient: ThreadsApiClient;
  status: ShellStatusStore;
  live: LiveStore;
  /**
   * The second stream (feed-widgets design-beside.md, KD-3): it watches the beside conversation or the sub-agent whose
   * tab's body is on screen and brings only its answer's text parts and `ready`; changes and attention come by `live` alone. Its own
   * announcer, which no live region reads, keeps «Connection lost» to one announcement.
   */
  besideLive: LiveStore;
  announcer: AnnouncerStore;
  feeds: ThreadFeeds;
  /** The signed-in user, read once per shell mount by the user block. */
  currentUser: CurrentUserStore;
  /** Browser notification permission and the offer LF-03 (live-feed KD-5). */
  notifications: NotificationsStore;
  /** Decisions waiting for the user (attention-push KD-4); created on first read, followed by `AttentionIcon`. */
  readonly awaitingCount: AwaitingCountStore;
  /**
   * The notification centre's rows and counts for the bell and its screen (attention-push KD-4); created on first read,
   * followed by `NotificationCentreWatch`.
   */
  readonly notificationCentre: NotificationCentreStore;
  /** Live data of library records (KD-2); created on first read, so a visit without records reads nothing. */
  readonly libraryIndex: ListIndex<RecordSummary>;
  /** The projects the user sees, by name; created on first read, read again each time the live stream opens. */
  readonly projects: ListIndex<Project>;
  /** The conversation search (conversation-search KD-7); created on first read, outlives navigation and the drawer. */
  readonly search: SearchStore;
  /** The archive screen's search, only in the archive (history-organisation KD-5); created on first read. */
  readonly archiveSearch: SearchStore;
  /** The command palette's search of conversations, archived ones included (KD-5); created on first read. */
  readonly paletteSearch: SearchStore;
  /** The find bar's search of the open conversation (chat-elements KD-5); scoped while the bar is open; created on first read. */
  readonly conversationFind: SearchStore;
  /** The place a feed scrolls to and marks: search, a message link and the outline set it (history-organisation KD-3). */
  feedTargets: FeedTargetStore;
  /** Chip and template text carried to a conversation's composer (KD-5), and each field saved (composer-context KD-1). */
  composerSeed: ComposerSeed;
  /**
   * The editor page of a record just created (design-web.md, KD-6): the create answers on the «new» address, and
   * the record's own address mounts a new editor, which opens "Saved".
   */
  createdHandoff: Handoff;
  /** The user's MCP connections: the user menu's count, "My access" and the feed's connect calls read them. */
  mcpConnections: McpConnectionsStore;
  /** SP-01: the month's spend, read once per shell. */
  spend: SpendStore;
  /** The user's models for the quota lines of a feed, one read shared while in flight. */
  feedModels: () => Promise<MyModels>;
  /** Unsaved changes on screen, asked about before every navigation (KD-4). */
  leaveGuard: LeaveGuard;
  /** Unsaved edits of documents by their panel tab's key, held in `leaveGuard` while changed (document-coediting KD-1). */
  editDrafts: EditDrafts;
  /** The panel's tabs of the conversation on screen, saved per conversation (feed-widgets KD-2, KD-3). */
  panel: PanelStore;
  /** The pinned ones and the sections of the conversation list, and their actions (history-organisation KD-1). */
  places: PlacesStore;
  listAdapter: ReturnType<typeof createThreadListAdapter>;
  /** The scopes every feed's assistant-ui runtime takes: the views of tool calls (`FeedRuntimeProvider`). */
  auiConfig: AuiConfig;
  /** Loads `url` in the whole tab (a page outside the shell, an OAuth connect redirect). */
  navigate: (url: string) => void;
  /** What an area renders of another it may not import, filled by the shell. */
  slots: ShellSlots;
};

/** Exported for tests that render a bare `Thread`, which announces through the shell's announcer. */
export const ShellServicesContext = createContext<ShellServices | null>(null);

/** The shell's live streams, announcer, feed stores and API client for the screens' components. */
export function useShellServices(): ShellServices {
  const services = useContext(ShellServicesContext);
  if (services === null)
    throw new Error(
      'useShellServices must be used inside ShellActionsProvider',
    );
  return services;
}

/** Subscribes to a slice of ShellStatus (statuses the runtime does not keep). */
export function useShellStatus<T>(selector: (state: ShellStatusState) => T): T {
  return useStore(useShellServices().status, selector);
}

/** What tells the open conversations and projects from the closed ones, for the shared answers about many rows. */
export function useAccess(): AccessState {
  return useShellStatus(
    useShallow(({ history, projectOf, closedProjects }) => ({
      history,
      projectOf,
      closedProjects,
    })),
  );
}
