'use client';

import { useEffect, useMemo, type ReactNode } from 'react';

import { useShellServices } from '../../../lib/shell';

import { FeedProvider } from './feed-context';

/**
 * The feed store of an agent's chat, handed to its parts through `FeedProvider`. It reads on mount and follows the
 * live stream: the agent's records, the state,
 * row and deletion of its conversation and `ready` re-read the page; the answer and reasoning parts of this agent
 * alone build the draft.
 * The main stream watches the conversation, so the
 * second stream watches the agent while the tab is on screen and brings those parts,
 * which the store, kept while the tab is open, puts into its draft. The provider is keyed by `agentId`, so another
 * agent gets a new store.
 */
export function AgentFeedProvider({
  agentId,
  children,
}: {
  agentId: string;
  children: ReactNode;
}) {
  const { feeds, live, besideLive } = useShellServices();
  const feed = useMemo(() => feeds.forAgent(agentId), [agentId, feeds]);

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

    const unsubscribers = [
      live.onChange({ kinds: ['entries'], agentId }, () => {
        if (shownThread() !== null) void feed.load();
      }),
      // The change names the conversation only, which the feed knows after its first read.
      live.onChange({ kinds: ['state', 'summary', 'deleted'] }, (change) => {
        if (shownThread() === change.threadId) void feed.load();
      }),
      live.onReady(reread),
      besideLive.onReady(reread),
      besideLive.onDelta((delta) => {
        if (delta.agentId === agentId) feed.applyDelta(delta);
      }),
    ];

    void besideLive.watch(`agent:${agentId}`);
    void feed.load();

    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe();
      besideLive.dispose();
    };
  }, [feed, live, besideLive, agentId]);

  return <FeedProvider feed={feed}>{children}</FeedProvider>;
}
