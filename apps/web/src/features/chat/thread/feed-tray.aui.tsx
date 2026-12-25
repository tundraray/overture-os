'use client';

import { ConversationAgents } from '@/features/chat/cards/conversation-agents';
import { QueueTray } from '@/features/chat/cards/queue-tray';
import { DelayedTray } from '@/features/chat/cards/delayed-tray';
import {
  ConnectReturnProvider,
  useChatConnectReturn,
} from '@/features/chat/cards/connect-card';
import {
  useWaitingStack,
  WaitingStack,
} from '@/features/chat/cards/waiting-stack';
import { useIsMobile } from '@/hooks/use-mobile';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import {
  orderAgents,
  runningScripts,
  trayEntries,
  waitingDecisions,
  type OptimisticEntry,
} from '@/features/chat/feed/to-feed';
import { viewSourceKeyOf } from '@/features/chat/feed/feed-store';
import { sourceOfKey } from '@/lib/shell/feed-source';
import { useShellServices } from '@/lib/shell/shell-services';
import { type Confirmation, type DelayedMessage } from '@overture-os/contracts';
import { useEffect, useEffectEvent, useMemo, useRef, type FC } from 'react';

/**
 * The area above the composer (message-queue.md, «Область над композером»; feed-widgets FW-07): a conversation's block
 * «Scheduled» (composer-context LT-02), the tree of its agents, the queue tray (CV-04)
 * and the waiting stack, 8 px apart and together within the height rule — half of the main area from 768 px, 40 % of the visible height below; nothing without a feed.
 */
export const FeedTray: FC = () =>
  useFeed() === null ? null : <FeedTrayArea />;

const NO_OPTIMISTIC: readonly OptimisticEntry[] = [];
const NO_DELAYED: readonly DelayedMessage[] = [];

const FeedTrayArea: FC = () => {
  const area = useRef<HTMLDivElement>(null);
  const view = useFeedSelector((state) => state.view, null);
  const optimistic = useFeedSelector(
    (state) => state.optimistic,
    NO_OPTIMISTIC,
  );
  const agents = useMemo(() => orderAgents(view?.children ?? []), [view]);
  const scripts = useMemo(() => runningScripts(view), [view]);
  const tray = useMemo(() => trayEntries(view, optimistic), [view, optimistic]);
  const decisions = useMemo(() => waitingDecisions(view), [view]);
  const stack = useWaitingStack(decisions, area);
  const source = viewSourceKeyOf(view);
  useDecisionTarget(source, decisions, stack.reveal);
  const connectFailed = useChatConnectReturn();
  const mobile = useIsMobile();
  const earliest = decisions[0]?.decisionId;
  const delayed = view?.kind === 'thread' ? view.delayed : NO_DELAYED;
  // The 8 px down to the composer stands outside the height limit, which the waiting stack's step fills to the pixel
  // at 360 × 780 (question-card.md, «Ширина < 480 px»).
  return (
    <div
      ref={area}
      className="mb-2 flex max-h-[40dvh] min-h-0 flex-col gap-2 empty:hidden md:max-h-[50dvh]"
    >
      <DelayedTray delayed={delayed} folded={mobile && decisions.length > 0} />
      {/* Another conversation's tree starts collapsed. */}
      <ConversationAgents key={source} agents={agents} scripts={scripts} />
      <QueueTray
        tray={tray}
        folded={mobile && decisions.length > 0}
        onToRequest={
          earliest === undefined ? null : () => stack.reveal(earliest)
        }
      />
      <ConnectReturnProvider value={connectFailed}>
        <WaitingStack view={view} stack={stack} />
      </ConnectReturnProvider>
    </div>
  );
};

/**
 * Takes the waiting card opened for this feed's source (the Overview's «Waiting for you») and
 * opens it as "To the request" does; a decision the stack no longer holds is not opened, and its target is dropped.
 */
function useDecisionTarget(
  source: string | null,
  decisions: readonly Confirmation[],
  reveal: (decisionId: string) => void,
): void {
  const { feedTargets } = useShellServices();
  const open = useEffectEvent((decisionId: string) => {
    if (decisions.some((decision) => decision.decisionId === decisionId))
      reveal(decisionId);
  });
  useEffect(() => {
    if (source === null) return;
    const feedSource = sourceOfKey(source);
    const take = (): void => {
      const taken = feedTargets.take(feedSource, 'decision');
      if (taken !== null) open(taken.decisionId);
    };
    take();
    return feedTargets.subscribe(take);
  }, [feedTargets, source]);
}
