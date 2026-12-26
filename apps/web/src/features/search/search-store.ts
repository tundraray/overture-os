import type { ConversationMatch } from '@overture-os/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';

import { describeApiError } from '@/lib/api/api-request';
import type { FeedTargetStore } from '@/features/chat/feed/feed-target-store';
import type { logger as appLogger } from '@/lib/logger';
import type { PanelStore } from '@/lib/shell/panel-store';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { startTimer } from '@/lib/timer';

/** Pause after the last keystroke before a search starts (UXRD SR-01). */
const SEARCH_DEBOUNCE_MS = 300;

/** The field searches from this many characters after trimming (UXRD SR-01, `ConversationSearchQuery.q`). */
const SEARCH_MIN_LENGTH = 2;

/** `idle` while the field holds fewer than SEARCH_MIN_LENGTH characters; `failed` — the last search failed. */
export type SearchStatus = 'idle' | 'loading' | 'ready' | 'failed';

export type SearchState = {
  /** The field's text as typed. */
  query: string;
  status: SearchStatus;
  /** Matches of the last applied answer, newest first; they stay while a new search runs (UXRD Screen 5). */
  matches: readonly ConversationMatch[];
  nextCursor: string | null;
  loadingMore: boolean;
  loadMoreFailed: boolean;
  /** `matchKey` of the last opened match (the opened state, search-result.md); lives until the field is cleared. */
  openedKey: string | null;
  /** The conversation searched alone (chat-elements KD-5): the find bar's; null — every conversation. */
  threadId: string | null;
};

export type SearchStore = StoreApi<SearchState> & {
  /** The field changed: searches after the pause, or resets the matches below SEARCH_MIN_LENGTH characters. */
  setQuery: (query: string) => void;
  /** Esc and «✕»: the field is empty and the conversation list is back. */
  clear: () => void;
  /** "Retry": searches the current text at once. */
  retry: () => void;
  /** "Show more": reads the page after `nextCursor`. Never rejects. */
  loadMore: () => Promise<void>;
  /** A match was opened from the list at `position` (1-based): its place becomes the feed target. */
  open: (match: ConversationMatch, position: number) => void;
  /**
   * Searches only `threadId` from now on, or every conversation again with null; either way the text, the matches and
   * the opened match go (chat-elements KD-5). Only the find bar's instance calls it.
   */
  scope: (threadId: string | null) => void;
};

type SearchLogger = Pick<typeof appLogger, 'info' | 'warn'>;

export type CreateSearchStoreInput = {
  api: Pick<ThreadsApiClient, 'searchConversations'>;
  /** The shell's one feed target: every instance of the search store sets it (history-organisation KD-3). */
  feedTargets: Pick<FeedTargetStore, 'open'>;
  /** A match of a sub-agent opens that agent's tab in its conversation's panel. */
  panel: Pick<PanelStore, 'open'>;
  logger: SearchLogger;
  /** Searches only the archived conversations: the archive screen's instance (history-organisation KD-5). */
  archived?: boolean;
};

/** Identifies a found place: one place is one match (DD KD-5). */
export function matchKey(match: ConversationMatch): string {
  return [
    match.place,
    match.threadId,
    match.agent?.agentId ?? '',
    match.seq ?? match.callId ?? '',
  ].join(':');
}

const trimmed = (query: string): string => query.trim();

/** The field holds a searchable text: matches stand in place of the conversation list (UXRD SR-01). */
export const isSearchActive = (state: SearchState): boolean =>
  trimmed(state.query).length >= SEARCH_MIN_LENGTH;

/**
 * Store of a conversation search (DD KD-7): field text, matches and the opened match. The shell has an instance per
 * place that searches; an opened match goes to the shared feed target.
 */
export function createSearchStore({
  api,
  feedTargets,
  panel,
  logger,
  archived = false,
}: CreateSearchStoreInput): SearchStore {
  const store = createStore<SearchState>()(() => ({
    query: '',
    status: 'idle',
    matches: [],
    nextCursor: null,
    loadingMore: false,
    loadMoreFailed: false,
    openedKey: null,
    threadId: null,
  }));
  const { getState: get, setState: set } = store;

  /** The query options of every page: the conversation searched alone, when there is one. */
  const scopeOf = (): { threadId?: string } => {
    const { threadId } = get();
    return threadId === null ? {} : { threadId };
  };

  /**
   * A page's matches. A scoped search drops the title: it is not a place in the feed, so the find bar neither counts
   * nor opens it (chat-elements Flow 2).
   */
  const placesOf = (
    matches: readonly ConversationMatch[],
  ): readonly ConversationMatch[] =>
    get().threadId === null
      ? matches
      : matches.filter((match) => match.place !== 'title');

  /** Bumped by every search and every reset: an answer to an older number is dropped. */
  let requestNo = 0;
  /** The trimmed text of the last started search. */
  let searched = '';
  let timer: ReturnType<typeof setTimeout> | undefined;

  const cancelTimer = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  async function search(): Promise<void> {
    cancelTimer();
    const q = trimmed(get().query);
    if (q.length < SEARCH_MIN_LENGTH) return;
    requestNo += 1;
    const number = requestNo;
    searched = q;
    set({ status: 'loading', loadingMore: false, loadMoreFailed: false });
    const durationMs = startTimer();
    try {
      const page = await api.searchConversations(q, {
        archived,
        ...scopeOf(),
      });
      if (number !== requestNo) return;
      const matches = placesOf(page.matches);
      set({ status: 'ready', matches, nextCursor: page.nextCursor });
      // The find bar opens the newest match at once, and with none drops the old mark (conversation-find.md, States).
      if (get().threadId === null) return;
      const [newest] = matches;
      if (newest === undefined) {
        set({ openedKey: null });
        feedTargets.open(null);
      } else open(newest, 1);
    } catch (error) {
      if (number !== requestNo) return;
      // The query text is the user's own words: never logged (DD §Security).
      logger.warn('conversation search failed', {
        durationMs: durationMs(),
        ...describeApiError(error),
      });
      set({ status: 'failed' });
    }
  }

  function reset(): void {
    cancelTimer();
    requestNo += 1;
    searched = '';
    set({
      status: 'idle',
      matches: [],
      nextCursor: null,
      loadingMore: false,
      loadMoreFailed: false,
      openedKey: null,
    });
  }

  function setQuery(query: string): void {
    set({ query });
    const q = trimmed(query);
    if (q.length < SEARCH_MIN_LENGTH) {
      reset();
      return;
    }
    // A space added or removed at the edge searches nothing new.
    if (q === searched && get().status !== 'failed') {
      cancelTimer();
      return;
    }
    cancelTimer();
    timer = setTimeout(() => void search(), SEARCH_DEBOUNCE_MS);
  }

  async function loadMore(): Promise<void> {
    const { status, nextCursor, loadingMore } = get();
    if (status !== 'ready' || nextCursor === null || loadingMore) return;
    const number = requestNo;
    set({ loadingMore: true, loadMoreFailed: false });
    const durationMs = startTimer();
    try {
      const page = await api.searchConversations(searched, {
        cursor: nextCursor,
        archived,
        ...scopeOf(),
      });
      if (number !== requestNo) return;
      set((state) => ({
        matches: [...state.matches, ...placesOf(page.matches)],
        nextCursor: page.nextCursor,
        loadingMore: false,
      }));
    } catch (error) {
      if (number !== requestNo) return;
      logger.warn('conversation search load more failed', {
        durationMs: durationMs(),
        ...describeApiError(error),
      });
      set({ loadingMore: false, loadMoreFailed: true });
    }
  }

  function open(match: ConversationMatch, position: number): void {
    set({ openedKey: matchKey(match) });
    if (match.place === 'title') {
      // A title match opens its conversation as usual: no feed target, so the open is logged here (DD §Security).
      logger.info('conversation search match opened', {
        place: match.place,
        position,
        found: true,
      });
      feedTargets.open(null);
      return;
    }
    // Focus is left to the found place, which the agent's feed focuses once it is drawn.
    if (match.agent !== null)
      panel.open(match.threadId, { kind: 'agent', ...match.agent }, null, null);
    feedTargets.open({
      kind: 'place',
      source:
        match.agent === null
          ? { kind: 'thread', threadId: match.threadId }
          : { kind: 'agent', agentId: match.agent.agentId },
      seq: match.seq,
      callId: match.callId,
      opener:
        get().threadId === null
          ? { kind: 'search', place: match.place, position }
          : { kind: 'find', position },
    });
  }

  function scope(threadId: string | null): void {
    set({ threadId, query: '' });
    reset();
  }

  return Object.assign(store, {
    setQuery,
    clear: () => setQuery(''),
    retry: () => void search(),
    loadMore,
    open,
    scope,
  });
}
