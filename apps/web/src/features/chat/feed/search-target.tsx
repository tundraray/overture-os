'use client';

import { useAuiState, type AssistantState } from '@assistant-ui/react';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useStore } from 'zustand';

import { useShellServices } from '@/lib/shell/shell-services';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import { viewSourceKeyOf } from '@/features/chat/feed/feed-store';
import { sourceKeyOf, type FeedSource } from '@/lib/shell/feed-source';
import {
  feedSeqOf,
  messageSeqsOf,
  type FeedView,
} from '@/features/chat/feed/to-feed';
import { isMobileViewport } from '@/hooks/use-mobile';
import { logger } from '@/lib/logger';
import type { FeedTarget } from '@/features/chat/feed/feed-target-store';

type PlaceTarget = Extract<FeedTarget, { kind: 'place' }>;

/**
 * The feed element an opened match marks (DD KD-7): a message by `seq`, or a tool-call block by `callId`. A new
 * object per opening: blocks compare it by identity to open once for each opening.
 */
export type SearchMark = { seq: number | null; callId: string | null };

const SearchMarkContext = createContext<SearchMark | null>(null);

/** Hands the feed's mark to its messages and tool-call blocks; null — nothing is marked. */
export const SearchMarkProvider = SearchMarkContext.Provider;

/**
 * The scroll margin that keeps an element `alignInUpperThird` scrolls to in the feed's upper third: 96 px, clear of
 * the find bar over the feed (8 px down, up to about 80 px tall with its snippet line).
 */
export const UPPER_THIRD_CLASS = 'scroll-mt-24';

/**
 * search-result.md, the match target: `--muted` across the element and a 2 px `--ring` bar on the left, static
 * (no transition). The bar stands 6 px out of the element's left edge, the gap in `--muted`, so it covers no text
 * and moves nothing; a message root holding a marked element drops its paint containment for it
 * (`SEARCH_MARK_ROOT_CLASS`).
 */
export const SEARCH_MARK_CLASS = `${UPPER_THIRD_CLASS} data-search-target:bg-muted data-search-target:shadow-[-6px_0_0_0_var(--color-muted),-8px_0_0_0_var(--color-ring)]`;

/**
 * On a message root with `content-visibility: auto`: its paint containment would clip the bar of a marked element
 * inside it. A marked element is on screen, so the root loses nothing by drawing without it then.
 */
export const SEARCH_MARK_ROOT_CLASS =
  'has-data-[search-target]:[content-visibility:visible]';

/**
 * A user's message: a band across it would hide its tinted bubble. The bubble takes a 2 px
 * `--ring` outline inside its edge instead (inside: the root's paint containment clips anything outside); the root
 * only keeps the scroll margin, `UPPER_THIRD_CLASS`. Goes on the bubble; the root is `group/message`.
 */
export const SEARCH_MARK_USER_BUBBLE_CLASS =
  'group-data-[search-target]/message:ring-2 group-data-[search-target]/message:ring-ring group-data-[search-target]/message:ring-inset';

/** The attributes that mark an element and let it take focus programmatically (search-result.md, opening). */
const markedProps = (marked: boolean) =>
  marked ? { 'data-search-target': '', tabIndex: -1 } : {};

/** The `seq` of the feed entry a message draws; null for any other message. */
const seqOf = (s: AssistantState): number | null => feedSeqOf(s.message.id);

/** The root props of a feed message: `data-seq` the feed finds it by, and the mark when it is the target. */
export function useMessageMarkProps() {
  const seq = useAuiState(seqOf);
  const mark = useContext(SearchMarkContext);
  return {
    ...(seq === null ? {} : { 'data-seq': seq }),
    ...markedProps(seq !== null && mark?.seq === seq),
  };
}

/**
 * The props of a text inside a turn's message: its own `data-seq` and the mark when it is the target; none for a text
 * without an entry (the draft's).
 */
export function useSeqMarkProps(seq: number | null) {
  const mark = useContext(SearchMarkContext);
  if (seq === null) return {};
  return { 'data-seq': seq, ...markedProps(mark?.seq === seq) };
}

/** The root props of a tool-call block: `data-call-id` the feed finds it by, and the mark when it is the target. */
export function useCallMarkProps(callId: string) {
  const mark = useContext(SearchMarkContext);
  return {
    'data-call-id': callId,
    ...markedProps(mark?.callId === callId),
  };
}

/**
 * A disclosure's open state that a new mark opens when it holds the target. The state changes during render, so the
 * target is already drawn when the feed looks for it; the user can still close it afterwards.
 */
export function useOpenOnMark(
  holdsTarget: (mark: SearchMark) => boolean,
): [boolean, (open: boolean) => void] {
  const mark = useContext(SearchMarkContext);
  const [open, setOpen] = useState(() => mark !== null && holdsTarget(mark));
  const [seen, setSeen] = useState(mark);
  if (mark !== seen) {
    setSeen(mark);
    if (mark !== null && holdsTarget(mark)) setOpen(true);
  }
  return [open, setOpen];
}

const sourceOf = (view: FeedView): FeedSource =>
  view.kind === 'thread'
    ? { kind: 'thread', threadId: view.threadId }
    : { kind: 'agent', agentId: view.agent.agentId };

/** The element a target points at: the call block of a tool result, else the message of its `seq`. */
const markOf = ({ seq, callId }: PlaceTarget): SearchMark =>
  callId !== null ? { seq: null, callId } : { seq, callId: null };

function selectorOf(mark: SearchMark): string | null {
  if (mark.callId !== null)
    return `[data-call-id="${CSS.escape(mark.callId)}"]`;
  if (mark.seq !== null) return `[data-seq="${mark.seq}"]`;
  return null;
}

/** The lowest `seq` among the drawn feed messages, a turn's message included; null while none draws an entry. */
const firstDrawnSeq = (s: AssistantState): number | null => {
  for (const message of s.thread.messages) {
    const [seq] = messageSeqsOf(message);
    if (seq !== undefined) return seq;
  }
  return null;
};

type Applied = {
  mark: SearchMark;
  target: PlaceTarget;
  /** `sourceKeyOf` the source whose feed took the target. */
  source: string;
  /** `openings` of the feed target store when the target was taken: a later opening drops the mark. */
  opening: number;
};

/**
 * Takes the pending target of the feed's own source from the feed target store once the whole history is drawn, and
 * returns the mark the feed hands down (DD KD-7, Flow 2; history-organisation KD-3). The target is scrolled to the upper
 * third, marked and focused; each opening is logged with its opener and whether the target was found. Without an element
 * (a call drawn as a card) nothing is marked (DC-4). A match older than the feed's first entry first has the feed
 * opened around it (live-feed KD-4), and is marked once the feed draws an entry not newer than it. The mark goes when another place is opened, when the feed shows
 * another source (the screens are not remounted between conversations or agents) and when the feed unmounts.
 */
export function useFeedSearchMark(
  containerRef: RefObject<HTMLElement | null>,
  historyPending: boolean,
): SearchMark | null {
  const { feedTargets } = useShellServices();
  const feedStore = useFeed();
  const drawnFrom = useAuiState(firstDrawnSeq);
  const openings = useStore(feedTargets, (state) => state.openings);
  const view = useFeedSelector(
    (state): FeedView | null => (state.loaded ? state.view : null),
    null,
  );
  const drawn = useAuiState(
    (s) => !s.thread.isLoading && s.thread.messages.length > 0,
  );
  const source = viewSourceKeyOf(view);
  const [applied, setApplied] = useState<Applied | null>(null);
  // A match whose entry the feed is being opened around; `settled` — the reads ended without its window.
  const [jump, setJump] = useState<{
    applied: Applied;
    seq: number;
    settled: boolean;
  } | null>(null);

  // Adjusted during render, so the old mark never shows on another source for a frame.
  const [seen, setSeen] = useState({ source, openings });
  let pending = jump;
  if (seen.source !== source || seen.openings !== openings) {
    setSeen({ source, openings });
    const replaced =
      applied !== null &&
      (applied.source !== source || applied.opening !== openings);
    if (replaced) setApplied(null);
    if (
      pending !== null &&
      (pending.applied.source !== source ||
        pending.applied.opening !== openings)
    ) {
      pending = null;
      setJump(null);
    }
  }
  // The feed was opened around the match: it is marked once its window is drawn, adjusted during render like `seen`.
  if (
    pending !== null &&
    (pending.settled || (drawnFrom !== null && drawnFrom <= pending.seq))
  ) {
    setJump(null);
    setApplied(pending.applied);
  }

  // Once the history is drawn, the feed takes its target now and whenever a new one is opened while it stays.
  useEffect(() => {
    if (view === null || !drawn || historyPending) return;
    const feedSource = sourceOf(view);
    const take = (): void => {
      const taken = feedTargets.take(feedSource, 'place');
      if (taken === null) return;
      const next: Applied = {
        mark: markOf(taken),
        target: taken,
        source: sourceKeyOf(feedSource),
        opening: feedTargets.getState().openings,
      };
      const { seq } = taken;
      const first = view.entries[0]?.seq;
      if (
        feedStore === null ||
        seq === null ||
        first === undefined ||
        seq >= first
      ) {
        setApplied(next);
        return;
      }
      setJump({ applied: next, seq, settled: false });
      // A failed read keeps the feed (logged by the store): the match is then opened as it is, found or not.
      void feedStore.openAt(seq).then(() => {
        const held = feedStore.getState().view?.entries[0]?.seq;
        if (held === undefined || held > seq)
          setJump((current) =>
            current?.applied === next ? { ...current, settled: true } : current,
          );
      });
    };
    take();
    return feedTargets.subscribe(take);
  }, [feedTargets, feedStore, view, drawn, historyPending]);

  const logged = useRef<Applied | null>(null);
  useEffect(() => {
    if (applied === null) return;
    const selector = selectorOf(applied.mark);
    const element =
      selector === null
        ? null
        : (containerRef.current?.querySelector<HTMLElement>(selector) ?? null);
    if (logged.current !== applied) {
      logged.current = applied;
      const { kind, ...details } = applied.target.opener;
      logger.info('feed target opened', {
        opener: kind,
        ...details,
        found: element !== null,
      });
    }
    if (element === null) {
      setApplied(null);
      return;
    }
    const feed = containerRef.current;
    if (feed === null) return;
    // An outline row keeps focus while the panel stays beside the feed; below 768 px the panel closed (DC-13). The
    // find bar keeps focus in its field on every step (conversation-find.md, Accessibility).
    const { kind } = applied.target.opener;
    const keepsFocus =
      kind === 'find' || (kind === 'outline' && !isMobileViewport());
    if (!keepsFocus) element.focus({ preventScroll: true });
    return alignInUpperThird(element, feed);
  }, [applied, containerRef]);

  return applied?.mark ?? null;
}

/**
 * Keeps `element` in the feed's upper third (its scroll margin) until the user scrolls, clicks or types; returns
 * the stop. A freshly drawn history settles under the scroll: messages with `content-visibility: auto` trade their
 * placeholder height for the real one as they come near the view, and the viewport scrolls itself to the bottom on
 * growth. So the element is aligned at once and again on every resize of the feed (the first callback comes with
 * observing, after the viewport's own scroll to the bottom in the same frame). Instant: a smooth scroll aims at a
 * position the settling layout moves. Used by a search target and by the "New messages" divider (improvements Flow 3).
 */
export function alignInUpperThird(
  element: HTMLElement,
  feed: HTMLElement,
): () => void {
  const align = () =>
    element.scrollIntoView({ block: 'start', behavior: 'instant' });
  align();
  const observer = new ResizeObserver(align);
  observer.observe(feed);
  const gestures = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
  const stop = () => {
    observer.disconnect();
    for (const gesture of gestures)
      window.removeEventListener(gesture, stop, true);
  };
  for (const gesture of gestures)
    window.addEventListener(gesture, stop, { capture: true, passive: true });
  return stop;
}
