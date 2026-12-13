import type { ConversationMatch } from '@overture-os/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';

import { sourceKeyOf, type FeedSource } from '@/lib/shell/feed-source';

/** Where a feed target was opened from, written to the open log (history-organisation KD-3). */
export type FeedTargetOpener =
  | { kind: 'search'; place: ConversationMatch['place']; position: number }
  /** The find bar of the open conversation (chat-elements KD-5): as `search`, but focus stays in the bar's field. */
  | { kind: 'find'; position: number }
  | { kind: 'link' }
  | { kind: 'outline' };

/**
 * What to open in the feed of `source`. `place` — a place the feed scrolls to, marks and focuses: the call block of
 * `callId` when set, else the message of `seq`; `seq` also has the feed opened around an entry older than the ones it
 * holds. `decision` — a waiting card the area above the composer of that feed opens, focusing its head.
 */
export type FeedTarget =
  | {
      kind: 'place';
      source: FeedSource;
      seq: number | null;
      callId: string | null;
      opener: FeedTargetOpener;
    }
  | { kind: 'decision'; source: FeedSource; decisionId: string };

export type FeedTargetKind = FeedTarget['kind'];

export type FeedTargetState = {
  /** The target no feed has taken yet. */
  target: FeedTarget | null;
  /** Counts the openings: a feed drops its mark when another place is opened. */
  openings: number;
};

export type FeedTargetStore = StoreApi<FeedTargetState> & {
  /** A place was opened; null — an opening with nothing to mark (a title match), so a pending target goes too. */
  open: (target: FeedTarget | null) => void;
  /**
   * Whoever shows targets of `kind` for `source` takes its target: returns it and clears it, or returns null and leaves
   * a target of another source or kind in place (the feed being left must not take the one meant for the feed being
   * opened, and the feed must not take the card meant for the area above its composer).
   */
  take: <K extends FeedTargetKind>(
    source: FeedSource,
    kind: K,
  ) => Extract<FeedTarget, { kind: K }> | null;
};

const isKind = <K extends FeedTargetKind>(
  target: FeedTarget,
  kind: K,
): target is Extract<FeedTarget, { kind: K }> => target.kind === kind;

/**
 * Shell store of the feed target: search, links and the outline set a place the feed takes;
 * the Overview's «Waiting for you» sets a card the area above the composer takes.
 */
export function createFeedTargetStore(): FeedTargetStore {
  const store = createStore<FeedTargetState>()(() => ({
    target: null,
    openings: 0,
  }));

  function open(target: FeedTarget | null): void {
    store.setState((state) => ({ target, openings: state.openings + 1 }));
  }

  function take<K extends FeedTargetKind>(
    source: FeedSource,
    kind: K,
  ): Extract<FeedTarget, { kind: K }> | null {
    const { target } = store.getState();
    if (
      target === null ||
      !isKind(target, kind) ||
      sourceKeyOf(target.source) !== sourceKeyOf(source)
    )
      return null;
    store.setState({ target: null });
    return target;
  }

  return Object.assign(store, { open, take });
}
