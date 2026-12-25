'use client';

import { useEffect, useMemo, type ReactNode } from 'react';
import { useShellServices } from '@/lib/shell/shell-services';
import { FeedProvider } from '@/features/chat/feed/feed-context';
import { createFeedStore } from '@/features/chat/feed/feed-store';
import { announcerWhile } from '@/lib/live/announcer-store';
import { logger } from '@/lib/logger';
import { useBesideTab } from '@/lib/shell/beside-tab';
import { isFocusInPanel } from '@/lib/shell/panel-store';

/**
 * The feed store of an agent's chat (design-web.md, KD-1, KD-2), handed to its parts through `FeedProvider`. It reads on mount and follows the live stream: the agent's records, the state,
 * row and deletion of its conversation and `ready` re-read the page (live-feed design-web.md, KD-1); the answer and reasoning parts of this agent alone build the draft.
 * On the agent's page the main stream watches the agent; in its panel tab the main one watches the conversation, so the
 * second stream watches the agent while the tab is on screen and brings those parts, and the feed announces only while
 * focus is in the panel. The provider is keyed by `agentId`, so another agent gets a new store.
 */
export function AgentFeedProvider({
  agentId,
  children,
}: {
  agentId: string;
  children: ReactNode;
}) {
  const { apiClient, live, besideLive, feeds, announcer } = useShellServices();
  const inPanel = useBesideTab() !== null;
  const feed = useMemo(
    () =>
      createFeedStore({
        source: { kind: 'agent', agentId },
        api: apiClient,
        announcer: inPanel
          ? announcerWhile(announcer, isFocusInPanel)
          : announcer,
        logger,
      }),
    [agentId, apiClient, announcer, inPanel],
  );

  useEffect(() => {
    // Before the first read the agent's conversation is unknown; that read shows the change.
    const shownThread = (): string | null => {
      const { view, loadError } = feed.getState();
      return view?.kind === 'agent' && loadError === null
        ? view.agent.threadId
        : null;
    };
    const reread = (): void => {
      // A missing agent stays missing; a failed first read gets another try with the stream back.
      if (feed.getState().loadError !== 'not_found') void feed.load();
    };
    const answers = inPanel ? besideLive : live;
    const unsubscribers = [
      feeds.showAgent(agentId, feed),
      live.onChange({ kinds: ['entries'], agentId }, () => {
        if (shownThread() !== null) void feed.load();
      }),
      // The change names the conversation only, which the page knows after its first read.
      live.onChange({ kinds: ['state', 'summary', 'deleted'] }, (change) => {
        if (shownThread() === change.threadId) void feed.load();
      }),
      live.onReady(reread),
      answers.onDelta((delta) => {
        if (delta.agentId === agentId) feed.applyDelta(delta);
      }),
    ];
    if (inPanel) {
      unsubscribers.push(besideLive.onReady(reread), () =>
        besideLive.dispose(),
      );
      void besideLive.watch(`agent:${agentId}`);
    }
    void feed.load();
    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      feed.dispose();
    };
  }, [feed, live, besideLive, feeds, agentId, inPanel]);

  return <FeedProvider feed={feed}>{children}</FeedProvider>;
}
