import { createContext, useContext } from 'react';
import type { AuiConfig } from '@assistant-ui/react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';
import type { MyModels } from '@overture-os/contracts';
import type { McpConnectionsStore } from '@/features/account/mcp-connections';
import type { AwaitingCountStore } from '@/features/agents/awaiting-count';
import type { AgentListStore } from '@/features/agents/agent-list-store';
import type { NotificationCentreStore } from '@/features/notification-centre/notification-centre-store';
import type { CurrentUserStore } from '@/features/auth/current-user';
import type { FeedStore } from '@/features/chat/feed/feed-store';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import type { LibraryIndex } from '@/features/library/library-index';
import type { SearchStore } from '@/features/search/search-store';
import type { FeedTargetStore } from '@/features/chat/feed/feed-target-store';
import type { NotificationsStore } from '@/lib/shell/notifications-store';
import type { createThreadListAdapter } from '@/features/shell/history/thread-list-adapter';
import type { PlacesStore } from '@/features/shell/history/places-store';
import type { SpendStore } from '@/features/shell/spend';
import type { AnnouncerStore } from '@/lib/live/announcer-store';
import type { LiveStore, LiveTarget } from '@/lib/live/live-store';
import type { ComposerSeed } from './composer-seed';
import type { EditDrafts } from './edit-drafts';
import type { LeaveGuard } from './leave-guard';
import type { PanelStore } from './panel-store';
import type { ShellSlots } from './shell-slots';
import type { ShellStatusState, ShellStatusStore } from './shell-status-store';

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
  /** Holds the store of the agent whose page or tab is on screen, which `AgentFeedProvider` made, until the returned release. */
  showAgent: (agentId: string, store: FeedStore) => () => void;
  /** Whether the agent of the stream's target — a conversation's root or the agent of an open page — works now. */
  isAnswering: (target: LiveTarget | null) => boolean;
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
  /** The "Agents" screen's store, one per shell; created on first read, so pages and expansion outlive a visit. */
  readonly agentList: AgentListStore;
  /** Decisions waiting for the user (attention-push KD-4); created on first read, followed by `AttentionIcon`. */
  readonly awaitingCount: AwaitingCountStore;
  /**
   * The notification centre's rows and counts for the bell and its screen (attention-push KD-4); created on first read,
   * followed by `NotificationCentreWatch`.
   */
  readonly notificationCentre: NotificationCentreStore;
  /** Live data of library records (KD-2); created on first read, so a visit without records reads nothing. */
  readonly libraryIndex: LibraryIndex;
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
  /** The agent a "Start over" opened: its header focuses its `h1` once its page has read it. */
  agentFocus: Handoff;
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
