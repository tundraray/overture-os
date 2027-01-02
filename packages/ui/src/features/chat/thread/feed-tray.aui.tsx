'use client';

import { useEffect, useEffectEvent, useMemo, useRef, type FC } from 'react';

import {
  runningScripts,
  sourceOfKey,
  trayEntries,
  viewSourceKeyOf,
  waitingDecisions,
  type FeedState,
  type OptimisticEntry,
} from '@overture-os/client';
import { type Confirmation, type DelayedMessage } from '@overture-os/contracts';

import { useIsMobile } from '../../../elements';
import { useAppPlatform } from '../../../lib';
import { useShellServices } from '../../../lib/shell';
import { orderAgents, useWaitingStack } from '../../../shared';
import { ConversationAgents } from '../cards/conversation-agents';
import { DelayedTray } from '../cards/delayed-tray';
import { QueueTray } from '../cards/queue-tray';
import { WaitingStack } from '../cards/waiting-stack';
import { useFeed, useFeedSelector } from '../feed/feed-context';

/**
 * The area above the composer: a conversation's block
 * «Scheduled», the tree of its agents, the queue tray
 * and the waiting stack, 8 px apart and together within the height rule — half of the main area from 768 px, 40 % of
 * the
 * visible height below, or up to 29rem while a card waits, never more than the room over the composer; nothing
 * without a feed.
 */
export const FeedTray: FC = () =>
  useFeed() === null ? null : <FeedTrayArea />;

const NO_OPTIMISTIC: readonly OptimisticEntry[] = [];
const NO_DELAYED: readonly DelayedMessage[] = [];
const NO_HELD: FeedState['held'] = [];

const FeedTrayArea: FC = () => {
  const area = useRef<HTMLDivElement>(null);
  const view = useFeedSelector((state) => state.view, null);

  const optimistic = useFeedSelector(
    (state) => state.optimistic,
    NO_OPTIMISTIC,
  );

  const held = useFeedSelector((state) => state.held, NO_HELD);
  const agents = useMemo(() => orderAgents(view?.children ?? []), [view]);
  const scripts = useMemo(() => runningScripts(view), [view]);
  const tray = useMemo(() => trayEntries(view, optimistic), [view, optimistic]);
  const decisions = useMemo(() => waitingDecisions(view), [view]);
  const stack = useWaitingStack(decisions, area);
  const source = viewSourceKeyOf(view);
  useDecisionTarget(source, decisions, stack.reveal);
  const { McpReturnScope } = useAppPlatform();
  const mobile = useIsMobile();
  const earliest = decisions[0]?.decisionId;
  const delayed = view?.kind === 'thread' ? view.delayed : NO_DELAYED;
  // The limit is a ceiling: on a short window the footer gives the area only what the composer leaves.
  return (
    <div
      ref={area}
      className="mb-2 flex max-h-[40dvh] min-h-0 flex-col gap-2 empty:hidden max-md:has-data-[slot=waiting-stack]:max-h-[max(40dvh,29rem)] md:max-h-[50dvh]"
    >
      <DelayedTray
        delayed={delayed}
        held={held}
        folded={mobile && decisions.length > 0}
      />
      {/* Another conversation's tree starts collapsed. */}
      <ConversationAgents key={source} agents={agents} scripts={scripts} />
      <QueueTray
        tray={tray}
        folded={mobile && decisions.length > 0}
        onToRequest={
          earliest === undefined ? null : () => stack.reveal(earliest)
        }
      />
      <McpReturnScope>
        <WaitingStack view={view} stack={stack} />
      </McpReturnScope>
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
    if (decisions.some((decision) => decision.decisionId === decisionId)) {
      reveal(decisionId);
    }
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
