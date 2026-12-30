'use client';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useId,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { useTranslations, useFormatter, useLocale } from 'use-intl';
import { ChevronDownIcon } from 'lucide-react';
import {
  AGENTS_ELICITATION_CONFIRMATION,
  LanguageSchema,
  type Confirmation,
} from '@overture-os/contracts';
import { agentDescription } from './builtin-name';
import { useIsAssistant } from './lib/shell/use-assistant';
import { WaitingFrameContext } from './card-parts';
import { useHeightFollow } from './use-height-follow';
import { prefersReducedMotion } from './motion';
import type { FeedView } from '@overture-os/client';
import { askedByChat, waitingSource } from './waiting-title';
import { useWaitingAsker, useWaitingTitle } from './use-waiting-title';
import { formatListTime } from './formats';
import { WAITING_GLYPH } from './tool-outcome';
import { StatusGlyph } from './status-glyph';
import { cn } from './utils';

/** The message field under the stack: a card may hold a focus target of its own, such as its folder button. */
const COMPOSER_FIELD = '[data-shell-focus$="composer"]';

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
  /** The head's id of a card: "To the request" moves the focus there. */
  headId: (decisionId: string) => string;
  /** A head's click: opens the card, or folds it when it is the open one. */
  toggle: (decisionId: string) => void;
  /** Opens the card and moves the focus onto its head: "To the request" and the Overview's «Waiting for you». */
  reveal: (decisionId: string) => void;
  /** Esc in a card: folds it into its head and puts the focus into the composer (question-card.md, Keyboard). */
  fold: (decisionId: string) => void;
};

/**
 * The state of the waiting stack above the composer (feed-widgets KD-5, Flow 2). `area` holds the agents' tree, the tray and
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
        ? (root?.parentElement?.querySelector<HTMLElement>(COMPOSER_FIELD) ??
          null)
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
        ?.querySelector<HTMLElement>(COMPOSER_FIELD)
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
  /**
   * The open card scrolls its body and the heads keep their height. From 768 px the card shrinks to the stack's height;
   * below, it keeps its own height up to a cap and the stack scrolls, so the body and the buttons are never squeezed.
   */
  open: boolean;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  useHeightFollow(row, leaving, leaving ? 0 : 'content');
  // A stack that scrolls shows an opened card from its head, so no button comes into view before what it decides.
  useLayoutEffect(() => {
    const card = row.current;
    const stack = card?.parentElement;
    if (!open || !card || !stack) return;
    stack.scrollTop +=
      card.getBoundingClientRect().top - stack.getBoundingClientRect().top;
  }, [open]);
  return (
    <div
      ref={row}
      inert={leaving}
      className={cn(
        open && 'flex min-h-0 flex-col max-md:max-h-80 max-md:shrink-0',
        leaving &&
          'overflow-hidden opacity-0 transition-[height,opacity] duration-(--duration-fast) ease-out',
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
  view: FeedView | null;
  decision: Confirmation;
  id: string;
  bodyId: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const asker = useWaitingAsker(decision, askedByChat(decision, view));
  const source = waitingSource(asker, decision, view);
  const title = useWaitingTitle(decision, view);
  const look = WAITING_GLYPH;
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
  inAssistant,
  item,
  stack,
  renderCard,
}: {
  view: FeedView | null;
  /** The stack stands in the assistant's conversation. */
  inAssistant: boolean;
  renderCard: (decision: Confirmation, byChat: boolean) => ReactNode;
  item: StackItem;
  stack: WaitingStackModel;
}) {
  const bodyId = useId();
  const t = useTranslations('agents.decision');
  const locale = LanguageSchema.parse(useLocale());
  const { decision } = item;
  const byChat = askedByChat(decision, view);
  // A sub-agent's card names its task in its head; a server's request names the server there instead.
  const matter =
    inAssistant && (byChat || decision.kind === AGENTS_ELICITATION_CONFIRMATION)
      ? t('matter', { matter: agentDescription(decision, locale) })
      : null;
  const expanded = item.leaving
    ? item.expanded
    : stack.expanded === decision.decisionId;
  return (
    <WaitingFrameContext.Provider
      value={{
        matter,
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
      {renderCard(decision, byChat)}
    </WaitingFrameContext.Provider>
  );
}

/**
 * The stack "Waiting for your answer" between the queue tray and the composer (feed-widgets UXRD FW-07, message-queue.md):
 * the open decisions of the run tree in the order they were made, one open, the others as heads. Nothing without
 * waiting cards. Its appearing takes no focus and leaves the panel as it is (AC-05.7).
 */
export function WaitingStackView({
  stack,
  view,
  renderCard,
}: {
  stack: WaitingStackModel;
  view: FeedView | null;
  renderCard: (decision: Confirmation, byChat: boolean) => ReactNode;
}) {
  const t = useTranslations('chat.waitingStack');
  const inAssistant = useIsAssistant(
    view?.kind === 'thread' ? view.chat.rootAgentId : null,
  );
  if (stack.items.length === 0) return null;
  return (
    <section
      aria-label={t('region')}
      data-slot="waiting-stack"
      className="bg-approval-subtle border-approval-border animate-in fade-in-0 flex min-h-0 w-full min-w-0 flex-col divide-y divide-approval-border rounded-lg border px-3 duration-(--duration-fast) max-md:overflow-y-auto"
    >
      {stack.items.map((item) => (
        <StackRow
          key={item.decision.decisionId}
          leaving={item.leaving}
          open={stack.expanded === item.decision.decisionId}
        >
          <WaitingItem
            view={view}
            inAssistant={inAssistant}
            item={item}
            stack={stack}
            renderCard={renderCard}
          />
        </StackRow>
      ))}
    </section>
  );
}
