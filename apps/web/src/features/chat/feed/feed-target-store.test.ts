import { describe, expect, it } from 'vitest';
import type { FeedSource } from '@/lib/shell/feed-source';
import {
  createFeedTargetStore,
  type FeedTarget,
  type FeedTargetKind,
} from './feed-target-store';

const CARD: FeedTarget = {
  kind: 'decision',
  source: { kind: 'thread', threadId: 't-1' },
  decisionId: 'd-1',
};

// Red when the feed takes the card meant for the area above its composer, or the feed being left takes the card
// meant for the conversation being opened, or a match is not cleared after it is taken.
describe('createFeedTargetStore — take', () => {
  it.each<{
    name: string;
    source: FeedSource;
    kind: FeedTargetKind;
    taken: FeedTarget | null;
    left: FeedTarget | null;
  }>([
    {
      name: 'a target of another kind is left in place',
      source: { kind: 'thread', threadId: 't-1' },
      kind: 'place',
      taken: null,
      left: CARD,
    },
    {
      name: 'a target of another source is left in place',
      source: { kind: 'thread', threadId: 't-2' },
      kind: 'decision',
      taken: null,
      left: CARD,
    },
    {
      name: 'a match is returned and cleared',
      source: { kind: 'thread', threadId: 't-1' },
      kind: 'decision',
      taken: CARD,
      left: null,
    },
  ])('$name', ({ source, kind, taken, left }) => {
    const store = createFeedTargetStore();
    store.open(CARD);

    expect(store.take(source, kind)).toEqual(taken);
    expect(store.getState().target).toEqual(left);
  });
});
