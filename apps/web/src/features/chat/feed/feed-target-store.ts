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
 * A place the feed of `source` scrolls to, marks and focuses: the call block of `callId` when set, else the message of
 * `seq`. `seq` also has the feed opened around an entry older than the ones it holds.
 */
export type FeedTarget = {
  source: FeedSource;
  seq: number | null;
  callId: string | null;
  opener: FeedTargetOpener;
};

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
   * The feed of `source` takes its target: returns it and clears it, or returns null and leaves a target of another
   * source in place (the feed being left must not take the one meant for the feed being opened).
   */
  take: (source: FeedSource) => FeedTarget | null;
};

/** Shell store of the feed target (history-organisation KD-3): search, links and the outline set it, the feed takes it. */
export function createFeedTargetStore(): FeedTargetStore {
  const store = createStore<FeedTargetState>()(() => ({
    target: null,
    openings: 0,
  }));

  function open(target: FeedTarget | null): void {
    store.setState((state) => ({ target, openings: state.openings + 1 }));
  }

  function take(source: FeedSource): FeedTarget | null {
    const { target } = store.getState();
    if (target === null || sourceKeyOf(target.source) !== sourceKeyOf(source))
      return null;
    store.setState({ target: null });
    return target;
  }

  return Object.assign(store, { open, take });
}
