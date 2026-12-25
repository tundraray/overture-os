'use client';

import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import {
  AssistantRuntimeProvider,
  type AssistantRuntime,
} from '@assistant-ui/react';
import { useBesideTab } from '@/lib/shell/beside-tab';
import { ShellActionsContext } from '@/lib/shell/shell-actions';
import { useShellServices } from '@/lib/shell/shell-services';
import { useStore } from 'zustand';
import type { PanelTab, PanelTabKind } from '@/lib/shell/panel-store';
import { parseShellRoute, threadPath } from '@/lib/shell-route';
import type { FeedState, FeedStore } from './feed-store';
import { feedThreadIdOf } from './to-feed';

const FeedContext = createContext<FeedStore | null>(null);

/**
 * Hands the feed store of the screen (a conversation or an agent page) to the thread's parts and
 * composer. `feed` is null where the screen has no store yet (`/` before the first message).
 */
export function FeedProvider({
  feed,
  children,
}: {
  feed: FeedStore | null;
  children: ReactNode;
}) {
  return <FeedContext.Provider value={feed}>{children}</FeedContext.Provider>;
}

/**
 * A feed's own assistant-ui runtime inside the shell's (a conversation beside, a sub-agent's chat). It takes no scope of the runtime around it, so it takes the shell's config itself: without it a tool call
 * with its own view would be the general call row there (feed-widgets KD-1).
 */
export function FeedRuntimeProvider({
  runtime,
  children,
}: {
  runtime: AssistantRuntime;
  children: ReactNode;
}) {
  const { auiConfig } = useShellServices();
  return (
    <AssistantRuntimeProvider runtime={runtime} config={auiConfig}>
      {children}
    </AssistantRuntimeProvider>
  );
}

/** The screen's feed store; null outside `FeedProvider` and for a conversation not created yet. */
export function useFeed(): FeedStore | null {
  return useContext(FeedContext);
}

/**
 * «Try again» of a feed's failed read: `retrying` until the read settles, since the store keeps its error meanwhile. A
 * retry of one feed does not show on another the screen moved to.
 */
export function useFeedRetry(): { retrying: boolean; retry: () => void } {
  const feed = useFeed();
  const [retried, setRetried] = useState<FeedStore | null>(null);
  return {
    retrying: feed !== null && retried === feed,
    retry: () => {
      if (feed === null) return;
      setRetried(feed);
      void feed
        .load()
        .finally(() =>
          setRetried((current) => (current === feed ? null : current)),
        );
    },
  };
}

const noSubscription = (): (() => void) => () => {};

/**
 * A slice of the screen's feed state, or `fallback` without a store. The selector must return a value
 * stored in the state (or a primitive): a new object on every call would re-render without end.
 */
export function useFeedSelector<T>(
  selector: (state: FeedState) => T,
  fallback: T,
): T {
  return useFeedStoreSelector(useFeed(), selector, fallback);
}

/** `useFeedSelector` for a component that holds the store itself rather than sitting under `FeedProvider`. */
export function useFeedStoreSelector<T>(
  feed: FeedStore | null,
  selector: (state: FeedState) => T,
  fallback: T,
): T {
  const read = (): T => (feed === null ? fallback : selector(feed.getState()));
  return useSyncExternalStore(
    feed === null ? noSubscription : feed.subscribe,
    read,
    read,
  );
}

/**
 * Tabs that name no conversation and read the one whose panel holds them: from the feed of another conversation, such as
 * the beside one, they would show the conversation on screen, so its cards offer no «Открыть»; moving it to the centre
 * shows them.
 */
const PANEL_CONVERSATION_TABS: ReadonlySet<PanelTabKind> = new Set(['run']);

/**
 * Opening a tab of `kind` from the feed (feed-widgets KD-6, FW-08, FW-09): in a conversation the
 * tab opens in the panel of the conversation on screen; on an agent page it goes into the agent's conversation, and the
 * user follows it there — only a conversation has the panel. Null — the feed has nowhere to open it, or `kind` is
 * null: the caller has no tab.
 */
export function useOpenTab(
  kind: PanelTabKind | null,
): ((tab: PanelTab, button: HTMLElement) => void) | null {
  const { panel } = useShellServices();
  // A bare thread outside the shell has no way to leave the page: an agent page there opens nothing.
  const actions = useContext(ShellActionsContext);
  const beside = useBesideTab();
  const onScreen = useStore(panel, (state) => state.threadId);
  const route = parseShellRoute(usePathname());
  const threadId = useFeedSelector((state) => feedThreadIdOf(state.view), null);
  if (kind === null) return null;
  if (route.kind === 'chat')
    return beside !== null &&
      threadId !== onScreen &&
      PANEL_CONVERSATION_TABS.has(kind)
      ? null
      : (tab, button) => panel.open(panel.getState().threadId, tab, button);
  if (route.kind !== 'agent' || threadId === null || actions === null)
    return null;
  return (tab) => {
    panel.open(threadId, tab);
    actions.leaveTo(threadPath(threadId));
  };
}

/** Opens the chat of a sub-agent as a tab, the pill showing `name`; null where the feed has nowhere to open it. */
export type OpenAgent =
  | ((agent: { agentId: string; name: string }, button: HTMLElement) => void)
  | null;

export function useOpenAgent(): OpenAgent {
  const openTab = useOpenTab('agent');
  if (openTab === null) return null;
  return ({ agentId, name }, button) =>
    openTab({ kind: 'agent', agentId, name }, button);
}
