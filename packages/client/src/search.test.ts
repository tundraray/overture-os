import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  conversationMatch,
  searchResponse,
} from '@overture-os/contracts/testing';

import { createFeedTargetStore } from './feed-target-store';
import { createSearchStore } from './search';

const logger = { info: vi.fn(), warn: vi.fn() };

/** Starts the search of `query` and lets its pause and its answer pass. */
async function typeAndSettle(
  store: ReturnType<typeof createSearchStore>,
  query: string,
): Promise<void> {
  store.setQuery(query);
  await vi.advanceTimersByTimeAsync(300);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

// the conversation search of the find bar. Red when a next page loses the
// conversation and brings places of other conversations, when a title match is counted as a place in the feed, or
// when `scope(null)` leaves the old text and matches behind.
describe('createSearchStore — a search scoped to one conversation', () => {
  it('sends every page with the conversation, leaves title matches out and opens the newest at once', async () => {
    const searchConversations = vi
      .fn()
      .mockResolvedValueOnce(
        searchResponse(
          [
            conversationMatch({ threadId: 't-1', place: 'title', seq: null }),
            conversationMatch({ threadId: 't-1', seq: 9 }),
            conversationMatch({ threadId: 't-1', seq: 5 }),
          ],
          'cursor-2',
        ),
      )
      .mockResolvedValueOnce(
        searchResponse([conversationMatch({ threadId: 't-1', seq: 2 })]),
      );

    const feedTargets = createFeedTargetStore();

    const store = createSearchStore({
      api: { searchConversations },
      feedTargets,
      panel: { open: vi.fn() },
      logger,
    });

    store.scope('t-1');
    await typeAndSettle(store, 'payment');
    await store.loadMore();

    expect(searchConversations.mock.calls).toEqual([
      ['payment', { archived: false, threadId: 't-1' }],
      ['payment', { cursor: 'cursor-2', archived: false, threadId: 't-1' }],
    ]);

    expect(store.getState().matches.map((match) => match.seq)).toEqual([
      9, 5, 2,
    ]);

    expect(feedTargets.getState().target).toEqual({
      kind: 'place',
      source: { kind: 'thread', threadId: 't-1' },
      seq: 9,
      callId: null,
      opener: { kind: 'find', position: 1 },
    });
  });

  it('scope(null) clears the text, the matches and the opened match', async () => {
    const searchConversations = vi
      .fn()
      .mockResolvedValue(
        searchResponse([conversationMatch({ threadId: 't-1', seq: 4 })]),
      );

    const store = createSearchStore({
      api: { searchConversations },
      feedTargets: createFeedTargetStore(),
      panel: { open: vi.fn() },
      logger,
    });

    store.scope('t-1');
    await typeAndSettle(store, 'payment');

    store.scope(null);

    expect(store.getState()).toMatchObject({
      threadId: null,
      query: '',
      status: 'idle',
      matches: [],
      nextCursor: null,
      openedKey: null,
    });
  });
});

describe('createSearchStore — answers out of order', () => {
  it('keeps the matches of the last typed text when an older answer arrives late', async () => {
    const older = Promise.withResolvers<ReturnType<typeof searchResponse>>();

    const searchConversations = vi
      .fn()
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce(
        searchResponse([conversationMatch({ threadId: 't-2', seq: 4 })]),
      );

    const store = createSearchStore({
      api: { searchConversations },
      feedTargets: createFeedTargetStore(),
      panel: { open: vi.fn() },
      logger,
    });

    await typeAndSettle(store, 'pay');
    await typeAndSettle(store, 'payment');

    older.resolve(
      searchResponse([conversationMatch({ threadId: 't-3', seq: 2 })]),
    );

    await vi.advanceTimersByTimeAsync(0);

    expect(store.getState().matches.map((match) => match.threadId)).toEqual([
      't-2',
    ]);
  });
});
