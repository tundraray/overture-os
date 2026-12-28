// live-feed / web - FeedStore window tests (no React, no network: `createFeedStore` over a stub `api`, as feed-store.test.ts).
// Design Doc: docs/features/live-feed/design-web.md (KD-2, KD-4, Flow 2, Flow 4). PRD: docs/features/live-feed/prd.md.
// Generated: 2026-11-28 | Part: web | Test type: Unit (provenAt: unit for the store half of AC-07.1 / AC-07.3 and UXRD LF-02)
//
// The store rules live here once; the integration file proves only that the button reaches them.
// Not tested: window size and `hasOlder` computation (server part), the scroll position of the viewer (needs a real browser, see
// the generation report), id stability `seq-N` (existing to-feed rule), "a match the feed already holds reads nothing" (the
// rule of search-target.tsx, shown by the second match of conversation-search-thread.int.test.tsx).

import {
  START_AGENT_TOOL,
  type AnswerToolCall,
  type ConversationView,
  type HistoryEntry,
  type HistoryQuery,
} from '@overture-os/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { createAnnouncerStore } from '@/lib/live/announcer-store';
import { historyEntry } from '@overture-os/contracts/testing';
import { conversationView, threadSummary } from '@/test/fixtures';
import { createFeedStore, type FeedStore } from './feed-store';

const THREAD = 't1';

/** Model answers at the given numbers. */
const answers = (...seqs: number[]) =>
  seqs.map((seq) => historyEntry({ kind: 'model_answer', seq }));

type Answer = () => ConversationView | Promise<ConversationView>;

/** A store whose reads are answered in order by `script`; `queries` records what each read asked. */
function storeOver(script: Answer[]): {
  store: FeedStore;
  queries: HistoryQuery[];
} {
  const queries: HistoryQuery[] = [];
  const api = {
    getConversation: vi.fn(async (_id: string, query: HistoryQuery) => {
      const answer = script[queries.length];
      queries.push(query);
      if (answer === undefined) throw new Error('read outside the script');
      return answer();
    }),
    unstarMessage: vi.fn(async () => undefined),
  } as unknown as ThreadsApiClient;
  const store = createFeedStore({
    source: { kind: 'thread', threadId: THREAD },
    api,
    announcer: createAnnouncerStore(),
    logger: { info: vi.fn(), warn: vi.fn() },
  });
  return { store, queries };
}

const seqsOf = (store: FeedStore): number[] =>
  (store.getState().view?.entries ?? []).map((entry) => entry.seq);

describe('feed-store - windows (KD-2, KD-4)', () => {
  // AC: AC-07.1 "Given a conversation of several thousand entries with nothing unread, when the user opens it, then the last entries are visible."
  // AC: AC-07.3 "…presses «Show earlier messages» and the earlier window loads, then this entry stays at the same place on screen." (store half: window goes before the entries)
  // Catches: a first read that still starts from the first entry (the whole conversation is read page by page); a window put
  //   after the entries or beforeSeq taken from the wrong end (duplicated or skipped entries); old conversation info that
  //   overwrites the newer one from the last catch-up (stale state/title shown).
  it('AC-07.1 AC-07.3: the first read takes the last window; loadEarlier puts the window before the entries and keeps the newer conversation info', async () => {
    const { store, queries } = storeOver([
      () =>
        conversationView({
          thread: threadSummary({ id: THREAD, title: 'New name' }),
          entries: answers(50, 51, 52),
          hasOlder: true,
        }),
      () =>
        conversationView({
          thread: threadSummary({ id: THREAD, title: 'Old name' }),
          entries: answers(47, 48, 49),
          hasOlder: false,
        }),
    ]);

    await store.load();
    expect(queries).toEqual([{}]);
    expect(seqsOf(store)).toEqual([50, 51, 52]);
    expect(store.getState().view?.hasOlder).toBe(true);

    await store.loadEarlier();
    expect(queries[1]).toEqual({ beforeSeq: 50 });
    expect(seqsOf(store)).toEqual([47, 48, 49, 50, 51, 52]);
    const { view } = store.getState();
    expect(view?.hasOlder).toBe(false);
    expect(view?.kind === 'thread' && view.thread.title).toBe('New name');

    // The start of the history is reached: nothing more is asked.
    await store.loadEarlier();
    expect(queries).toHaveLength(2);
  });

  // AC: AC-07.3 failure path - design-web FR-07 "A load that failed shows MC-1 and «Retry»… «Retry» loads the same window."
  // Catches: a failed load that wipes or reorders the read entries; a retry that asks for another window (a hole in the history).
  it('FR-07: a failed window load keeps the entries and flags the error; the retry asks for the same window', async () => {
    const { store, queries } = storeOver([
      () => conversationView({ entries: answers(50, 51), hasOlder: true }),
      () => Promise.reject(new Error('network down')),
      () => conversationView({ entries: answers(48, 49), hasOlder: true }),
    ]);
    await store.load();

    await store.loadEarlier();
    expect(store.getState().earlierFailed).toBe(true);
    expect(seqsOf(store)).toEqual([50, 51]);

    await store.loadEarlier();
    expect(queries.slice(1)).toEqual([{ beforeSeq: 50 }, { beforeSeq: 50 }]);
    expect(store.getState().earlierFailed).toBe(false);
    expect(seqsOf(store)).toEqual([48, 49, 50, 51]);
  });

  // AC: UXRD LF-02 / KD-4 "A match with an entry number the feed does not hold, the feed opens: the window before the entry by beforeSeq, the page after it by afterSeq…"
  // Catches: two separate store updates (the mark is placed on a half-built feed); a hole kept between the match and the end of
  //   the conversation; catch-up racing the reveal (reads interleave and entries duplicate).
  it('KD-4: a match older than the feed opens with the window before it and one page after, then catch-up appends below', async () => {
    const { store, queries } = storeOver([
      () => conversationView({ entries: answers(90, 91), hasOlder: true }),
      () => conversationView({ entries: answers(38, 39, 40), hasOlder: true }),
      () => conversationView({ entries: answers(41, 42), nextAfterSeq: 42 }),
      () => conversationView({ entries: answers(43) }),
      () => conversationView({ entries: [] }),
    ]);
    await store.load();
    const shown: number[][] = [];
    store.subscribe(() => {
      const seqs = seqsOf(store);
      if (seqs.join() !== shown.at(-1)?.join()) shown.push(seqs);
    });

    // A live re-read asked while the jump is still reading: it waits its turn in the one queue.
    const opened = store.openAt(40);
    await Promise.all([opened, store.load()]);
    await vi.waitFor(() => expect(seqsOf(store)).toContain(43));

    expect(queries.slice(1, 4)).toEqual([
      { beforeSeq: 41 },
      { afterSeq: 40 },
      { afterSeq: 42 },
    ]);
    // One change holds the match with both its sides; the rest of the history lands below it, nothing twice.
    expect(shown).toEqual([
      [38, 39, 40, 41, 42],
      [38, 39, 40, 41, 42, 43],
    ]);
    expect(store.getState().view?.hasOlder).toBe(true);
  });

  // composer-context KD-6, DC-5: each page reports `starredSeqs` and `unavailableMentions` for its own entries only.
  // Catches: a live re-read or an earlier window that drops the stars of the entries read before (stars vanish after the next
  //   answer); a star taken off that leaves the star on another message with the same text (the window is not re-read).
  it("KD-6: re-reads and earlier windows keep the read entries' stars; taking a star off re-reads the stars of the window", async () => {
    const { store, queries } = storeOver([
      () =>
        conversationView({
          entries: answers(50, 51),
          starredSeqs: [50],
          hasOlder: true,
        }),
      () => conversationView({ entries: answers(52), starredSeqs: [52] }),
      () =>
        conversationView({
          entries: answers(48, 49),
          starredSeqs: [48],
          hasOlder: false,
        }),
      () =>
        conversationView({ entries: answers(48, 49, 50), nextAfterSeq: 50 }),
      () => conversationView({ entries: answers(51, 52), starredSeqs: [52] }),
    ]);
    const starredOf = (): number[] => {
      const { view } = store.getState();
      return view?.kind === 'thread'
        ? [...view.starredSeqs].sort((a, b) => a - b)
        : [];
    };
    await store.load();
    await store.load();
    await store.loadEarlier();
    expect(starredOf()).toEqual([48, 50, 52]);

    await store.setStar(50, false);
    expect(queries.slice(3)).toEqual([{ afterSeq: 47 }, { afterSeq: 50 }]);
    // The server took the star off 48 and 50 together (same text): the window's re-read says so.
    expect(starredOf()).toEqual([52]);
  });
});

// A late operation or a late launch changes the projection of an existing answer, not its seq.
// Catches: a refresh that re-reads only answers with an open procedure, so a live read that landed between the model step's
//   commit and the tool step's commit keeps the launch call without `agentIds` and its subagent block never appears until a reload.
it.each<{
  row: string;
  call: (done: boolean) => AnswerToolCall;
  next: HistoryEntry;
}>([
  {
    row: 'an open procedure',
    call: (done) => ({
      callId: 'procedure-call',
      tool: 'procedure__investigate',
      server: null,
      args: {},
      state: done ? 'done' : 'requested',
      procedure: {
        name: 'investigate',
        description: 'Investigate the failure',
        status: done ? 'completed' : 'running',
        operations: [
          {
            id: 'analyze',
            title: 'analyze',
            kind: 'task',
            callId: 'operation',
            status: done ? 'completed' : 'running',
          },
        ],
      },
    }),
    next: historyEntry({ kind: 'model_answer', seq: 12 }),
  },
  {
    row: 'a launch call read before its tool step committed',
    call: (done) => ({
      callId: 'launch-call',
      tool: START_AGENT_TOOL,
      server: null,
      args: {},
      state: done ? 'done' : 'requested',
      ...(done ? { agentIds: ['agent-1'] } : {}),
    }),
    next: historyEntry({
      kind: 'tool_result',
      seq: 12,
      content: { callId: 'launch-call', tool: START_AGENT_TOOL, server: null },
    }),
  },
])(
  'refreshes $row in an older loaded answer without appending it',
  async ({ call, next }) => {
    const parent = (done: boolean) =>
      historyEntry({
        kind: 'model_answer',
        seq: 10,
        content: { toolCalls: [call(done)] },
      });
    const { store, queries } = storeOver([
      () => conversationView({ entries: [parent(false), ...answers(11)] }),
      () => conversationView({ entries: [next] }),
      () => conversationView({ entries: [parent(true), ...answers(11), next] }),
      () => conversationView({ entries: [] }),
    ]);
    await store.load();
    await store.load();
    expect(seqsOf(store)).toEqual([10, 11, 12]);
    expect(store.getState().view?.entries[0]).toEqual(parent(true));
    expect(queries).toEqual([{}, { afterSeq: 11 }, { afterSeq: 9 }]);
    await store.load();
    expect(queries.at(-1)).toEqual({ afterSeq: 12 });
    expect(queries).toHaveLength(4);
  },
);
