'use client';

import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { ChevronDownIcon } from 'lucide-react';
import type { Confirmation } from '@overture-os/contracts';
import { agentStatusGlyph, StatusGlyph } from '@/components/agent-status';
import { WaitingFrameContext } from '@/features/chat/cards/card-parts';
import { useShellServices } from '@/lib/shell/shell-services';
import { useFeed } from '@/features/chat/feed/feed-context';
import {
  askedByChat,
  waitingSourceOf,
  waitingTitleOf,
  type FeedView,
} from '@/features/chat/feed/to-feed';
import { useValueText } from '@/components/announcer';
import { formatListTime } from '@/i18n/formats';
import { cn } from '@/lib/utils';

/** Which card is open: the cards in order, the open one, and whether the employee folded the open one. */
type Tracked = {
  ids: readonly string[];
  expanded: string | null;
  folded: boolean;
};

/**
 * message-queue.md, the stack's States: the earliest card opens unless the employee folded the stack; an answered open
 * card hands the opening to the next one in order; a new card stays folded while another is open.
 */
function follow(state: Tracked, ids: readonly string[]): Tracked {
  if (state.expanded !== null && ids.includes(state.expanded))
    return { ...state, ids };
  if (state.expanded !== null) {
    const after = state.ids.slice(state.ids.indexOf(state.expanded) + 1);
    const next = after.find((id) => ids.includes(id)) ?? ids[0] ?? null;
    return { ids, expanded: next, folded: false };
  }
  if (ids.length === 0) return { ids, expanded: null, folded: false };
  return { ids, expanded: state.folded ? null : ids[0], folded: state.folded };
}

export type WaitingStackModel = {
  decisions: readonly Confirmation[];
  expanded: string | null;
  /** The head's id of a card: "To the request" and the strip move the focus there. */
  headId: (decisionId: string) => string;
  /** A head's click: opens the card, or folds it when it is the open one. */
  toggle: (decisionId: string) => void;
  /** Opens the card and moves the focus onto its head: "To the request" and a waiting agent of the strip. */
  reveal: (decisionId: string) => void;
};

/**
 * The state of the waiting stack above the composer (feed-widgets KD-5, Flow 2). `area` holds the strip, the tray and
 * the stack: after an answer taken there the focus goes to the next open head, or into the composer beside it when
 * the stack is empty (message-queue.md, «Фокус в стопке»).
 */
export function useWaitingStack(
  decisions: readonly Confirmation[],
  area: RefObject<HTMLElement | null>,
): WaitingStackModel {
  const prefix = useId();
  const ids = decisions.map((decision) => decision.decisionId);
  const [tracked, setTracked] = useState<Tracked>(() =>
    follow({ ids: [], expanded: null, folded: false }, ids),
  );
  /** The open card at the previous commit: an answer is that card gone from the stack. */
  const shown = useRef<string | null>(null);
  const revealed = useRef(false);
  const headId = (decisionId: string): string => `${prefix}-${decisionId}`;

  let current = tracked;
  if (tracked.ids.join() !== ids.join()) {
    current = follow(tracked, ids);
    setTracked(current);
  }

  const { expanded } = current;
  useEffect(() => {
    const before = shown.current;
    shown.current = expanded;
    const reveal = revealed.current;
    revealed.current = false;
    const answered = before !== null && !ids.includes(before);
    if (!reveal && !answered) return;
    const root = area.current;
    const active = document.activeElement;
    // An answer given elsewhere (another copy, another browser tab) leaves the focus where the employee is.
    if (
      !reveal &&
      active !== document.body &&
      !(root?.contains(active) ?? false)
    )
      return;
    const target =
      expanded === null
        ? (root?.parentElement?.querySelector<HTMLElement>(
            '[data-shell-focus]',
          ) ?? null)
        : document.getElementById(headId(expanded));
    target?.focus();
  });

  return {
    decisions,
    expanded,
    headId,
    toggle: (decisionId) =>
      setTracked((state) =>
        state.expanded === decisionId
          ? { ...state, expanded: null, folded: true }
          : { ...state, expanded: decisionId, folded: false },
      ),
    reveal: (decisionId) => {
      revealed.current = true;
      setTracked((state) => ({
        ...state,
        expanded: decisionId,
        folded: false,
      }));
    },
  };
}

/** Part 4: the head — the waiting icon, who asks and the card's title on one line, the time and the chevron. */
function WaitingHead({
  view,
  decision,
  id,
  bodyId,
  expanded,
  onToggle,
}: {
  view: FeedView;
  decision: Confirmation;
  id: string;
  bodyId: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const valueText = useValueText();
  const source = waitingSourceOf(view, decision);
  const title = valueText(waitingTitleOf(decision));
  const look = agentStatusGlyph('awaiting_confirmation');
  return (
    <button
      type="button"
      id={id}
      aria-expanded={expanded}
      aria-controls={bodyId}
      onClick={onToggle}
      className="focus-visible:ring-ring flex h-8 w-full min-w-0 items-center gap-2 rounded-sm text-start text-sm leading-5 outline-none focus-visible:ring-2 touch:h-10"
    >
      <span className={cn('shrink-0', look.tone)}>
        <StatusGlyph Icon={look.Icon} spinning={false} />
      </span>
      <span className="min-w-0 flex-1 truncate">
        {source !== null && (
          <span className="text-muted-foreground">
            {t.rich(source.key, {
              ...source.values,
              link: (chunks) => chunks,
            })}{' '}
          </span>
        )}
        <span className="text-foreground font-medium">{String(title)}</span>
      </span>
      <time
        dateTime={decision.createdAt}
        className="text-muted-foreground shrink-0 text-xs leading-4 tabular-nums"
      >
        {formatListTime(format, decision.createdAt)}
      </time>
      <ChevronDownIcon
        aria-hidden
        className={cn(
          'text-muted-foreground size-3 shrink-0 transition-transform duration-(--duration-fast)',
          expanded && 'rotate-180',
        )}
      />
    </button>
  );
}

/** One card of the stack: the stack gives the head and the opening, the registry entry of its kind the rest. */
function WaitingItem({
  view,
  decision,
  stack,
}: {
  view: FeedView;
  decision: Confirmation;
  stack: WaitingStackModel;
}) {
  const feed = useFeed();
  const bodyId = useId();
  const { feedWidgets } = useShellServices().slots;
  if (feed === null) return null;
  const expanded = stack.expanded === decision.decisionId;
  const Card = feedWidgets[decision.kind].waiting;
  return (
    <WaitingFrameContext.Provider
      value={{
        expanded,
        bodyId,
        head: (
          <WaitingHead
            view={view}
            decision={decision}
            id={stack.headId(decision.decisionId)}
            bodyId={bodyId}
            expanded={expanded}
            onToggle={() => stack.toggle(decision.decisionId)}
          />
        ),
      }}
    >
      <Card
        confirmation={decision}
        byChat={askedByChat(view, decision)}
        onDecide={(answer) => feed.decide(decision.decisionId, answer)}
      />
    </WaitingFrameContext.Provider>
  );
}

/**
 * The stack "Waiting for your answer" between the queue tray and the composer (feed-widgets UXRD FW-07, message-queue.md):
 * the open decisions of the run tree in the order they were made, one open, the others as heads. Nothing without
 * waiting cards. Its appearing takes no focus and leaves the panel as it is (AC-05.7).
 */
export function WaitingStack({
  view,
  stack,
}: {
  view: FeedView | null;
  stack: WaitingStackModel;
}) {
  const t = useTranslations('chat.waitingStack');
  if (view === null || stack.decisions.length === 0) return null;
  return (
    <section
      aria-label={t('region')}
      data-slot="waiting-stack"
      className="bg-approval-subtle border-approval-border animate-in fade-in-0 flex min-h-0 w-full min-w-0 flex-col divide-y divide-approval-border rounded-lg border px-3 duration-(--duration-fast) last:mb-2"
    >
      {stack.decisions.map((decision) => (
        <WaitingItem
          key={decision.decisionId}
          view={view}
          decision={decision}
          stack={stack}
        />
      ))}
    </section>
  );
}
