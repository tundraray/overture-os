'use client';

import { InterruptButton } from '@/features/chat/cards/interrupt-button';
import { AgentsStrip } from '@/features/chat/cards/agents-strip';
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
  canInterrupt,
  stripAgents,
  trayEntries,
  waitingDecisions,
  type OptimisticEntry,
} from '@/features/chat/feed/to-feed';
import { type DelayedMessage } from '@overture-os/contracts';
import { useMemo, useRef, type FC } from 'react';

/**
 * The area above the composer (message-queue.md, «Область над композером»; feed-widgets FW-07): a conversation's block
 * «Scheduled» (composer-context LT-02), its strip "Conversation agents" (improvements IM-11), the queue tray (CV-04)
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
  const agents = useMemo(() => stripAgents(view), [view]);
  const tray = useMemo(() => trayEntries(view, optimistic), [view, optimistic]);
  const decisions = useMemo(() => waitingDecisions(view), [view]);
  const stack = useWaitingStack(decisions, area);
  const connectFailed = useChatConnectReturn();
  const mobile = useIsMobile();
  const earliest = decisions[0]?.decisionId;
  const delayed = view?.kind === 'thread' ? view.delayed : NO_DELAYED;
  return (
    <div
      ref={area}
      className="flex max-h-[40dvh] min-h-0 flex-col gap-2 empty:hidden md:max-h-[50dvh]"
    >
      <DelayedTray delayed={delayed} folded={mobile && decisions.length > 0} />
      <AgentsStrip agents={agents} onOpenDecision={stack.reveal} />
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
 * KD-2 UXRD: "Interrupt" next to "Send" while the agent works (`canInterrupt`); a pending
 * decision, an idle agent and a screen without a feed have none.
 */
export const FeedInterrupt: FC = () => {
  const feed = useFeed();
  const interruptible = useFeedSelector(
    (state) => canInterrupt(state.view),
    false,
  );
  if (feed === null || !interruptible) return null;
  return <InterruptButton onInterrupt={() => feed.interrupt()} />;
};
