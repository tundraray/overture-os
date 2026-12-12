'use client';

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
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
import { prefersReducedMotion } from '@/features/chat/cards/queue-tray';
import { formatListTime } from '@/i18n/formats';
import { cn } from '@/lib/utils';

/** Which card is open: the cards in order, the open one, and whether the user folded the open one. */
type Tracked = {
  ids: readonly string[];
  expanded: string | null;
  folded: boolean;
};

/**
 * message-queue.md, the stack's States: the earliest card opens unless the user folded the stack; an answered open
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

/** A card the stack draws: an open decision, or one just answered that collapses in its place, open or folded as it was. */
export type StackItem =
  | { decision: Confirmation; leaving: false }
  | { decision: Confirmation; leaving: true; expanded: boolean };

/**
 * message-queue.md, the stack's «Ответ»: a card gone from the open decisions stays in its place while it collapses over
 * 150 ms; under reduced motion it goes at once. New decisions come last, in the order they were made.
 */
function settle(
  items: readonly StackItem[],
  decisions: readonly Confirmation[],
  expandedBefore: string | null,
): StackItem[] {
  const reduced = prefersReducedMotion();
  const kept = items.flatMap((item): StackItem[] => {
    const id = item.decision.decisionId;
    const now = decisions.find((decision) => decision.decisionId === id);
    if (now !== undefined) return [{ decision: now, leaving: false }];
    if (reduced) return [];
    return [
      item.leaving
        ? item
        : {
            decision: item.decision,
            leaving: true,
            expanded: id === expandedBefore,
          },
    ];
  });
  const known = new Set(kept.map((item) => item.decision.decisionId));
  return [
    ...kept,
    ...decisions
      .filter((decision) => !known.has(decision.decisionId))
      .map((decision): StackItem => ({ decision, leaving: false })),
  ];
}

export type WaitingStackModel = {
  decisions: readonly Confirmation[];
  /** What the stack draws: the open decisions and the answered ones still collapsing. */
  items: readonly StackItem[];
  expanded: string | null;
  /** The head's id of a card: "To the request" and the strip move the focus there. */
  headId: (decisionId: string) => string;
  /** A head's click: opens the card, or folds it when it is the open one. */
  toggle: (decisionId: string) => void;
  /** Opens the card and moves the focus onto its head: "To the request" and a waiting agent of the strip. */
  reveal: (decisionId: string) => void;
  /** Esc in a card: folds it into its head and puts the focus into the composer (question-card.md, Keyboard). */
  fold: (decisionId: string) => void;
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
  const [items, setItems] = useState<readonly StackItem[]>(() =>
    settle([], decisions, null),
  );
  /** The open card at the previous commit: an answer is that card gone from the stack. */
  const shown = useRef<string | null>(null);
  const revealed = useRef(false);
  const headId = (decisionId: string): string => `${prefix}-${decisionId}`;

  let current = tracked;
  let drawn = items;
  if (tracked.ids.join() !== ids.join()) {
    current = follow(tracked, ids);
    setTracked(current);
    drawn = settle(items, decisions, tracked.expanded);
    setItems(drawn);
  }
  // A re-read brings the same open decisions in new objects: the cards draw the fresh ones.
  drawn = drawn.map((item) =>
    item.leaving
      ? item
      : {
          decision:
            decisions.find(
              (decision) => decision.decisionId === item.decision.decisionId,
            ) ?? item.decision,
          leaving: false,
        },
  );

  const leavingIds = drawn
    .filter((item) => item.leaving)
    .map((item) => item.decision.decisionId)
    .join();
  useEffect(() => {
    if (leavingIds === '') return;
    const timer = setTimeout(
      () => setItems((was) => was.filter((item) => !item.leaving)),
      COLLAPSE_MS,
    );
    return () => clearTimeout(timer);
  }, [leavingIds]);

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
    // An answer given elsewhere (another copy, another browser tab) leaves the focus where the user is; the bottom
    // sheet of a card stands outside the area but is the card's own.
    if (
      !reveal &&
      active !== document.body &&
      !(root?.contains(active) ?? false) &&
      (active === null || active.closest('[data-waiting-sheet]') === null)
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
    items: drawn,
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
    fold: (decisionId) => {
      setTracked((state) =>
        state.expanded === decisionId
          ? { ...state, expanded: null, folded: true }
          : state,
      );
      area.current?.parentElement
        ?.querySelector<HTMLElement>('[data-shell-focus]')
        ?.focus();
    },
  };
}

/** The collapse of an answered card (message-queue.md, «Ответ»). */
const COLLAPSE_MS = 150;

/**
 * A card's place in the stack. An answered card turns inert and collapses from its height to nothing with a fade; the
 * same element stays, so the card keeps what it showed while it goes.
 */
function StackRow({
  leaving,
  open,
  children,
}: {
  leaving: boolean;
  /** The open card shrinks to the stack's height and scrolls its body; the heads keep theirs. */
  open: boolean;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = row.current;
    if (!leaving || element === null) return;
    element.style.height = `${element.offsetHeight}px`;
    // The start height is laid out before the transition to zero begins.
    void element.offsetHeight;
    element.style.height = '0px';
    element.style.opacity = '0';
  }, [leaving]);
  return (
    <div
      ref={row}
      inert={leaving}
      className={cn(
        open && 'flex min-h-0 flex-col',
        leaving &&
          'overflow-hidden transition-[height,opacity] duration-(--duration-fast) ease-out',
      )}
    >
      {children}
    </div>
  );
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
      className="focus-visible:ring-ring flex h-8 w-full min-w-0 items-center gap-2 rounded-sm text-start text-ui outline-none focus-visible:ring-2 touch:h-10"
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
        className="text-muted-foreground shrink-0 text-caption tabular-nums"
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
  item,
  stack,
}: {
  view: FeedView;
  item: StackItem;
  stack: WaitingStackModel;
}) {
  const feed = useFeed();
  const bodyId = useId();
  const { feedWidgets } = useShellServices().slots;
  if (feed === null) return null;
  const { decision } = item;
  const expanded = item.leaving
    ? item.expanded
    : stack.expanded === decision.decisionId;
  const Card = feedWidgets[decision.kind].waiting;
  return (
    <WaitingFrameContext.Provider
      value={{
        expanded,
        bodyId,
        fold: () => stack.fold(decision.decisionId),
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
  if (view === null || stack.items.length === 0) return null;
  return (
    <section
      aria-label={t('region')}
      data-slot="waiting-stack"
      className="bg-approval-subtle border-approval-border animate-in fade-in-0 flex min-h-0 w-full min-w-0 flex-col divide-y divide-approval-border rounded-lg border px-3 duration-(--duration-fast)"
    >
      {stack.items.map((item) => (
        <StackRow
          key={item.decision.decisionId}
          leaving={item.leaving}
          open={stack.expanded === item.decision.decisionId}
        >
          <WaitingItem view={view} item={item} stack={stack} />
        </StackRow>
      ))}
    </section>
  );
}
