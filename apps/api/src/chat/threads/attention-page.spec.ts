import type { ConversationState, ThreadListItem } from '@overture-os/contracts';

import {
  attentionPage,
  decodeAttentionCursor,
  type AttentionCursor,
} from './attention-page';

const uuidOf = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Conversation `n` in `state`, its event `minute` minutes after 09:00. */
const item = (
  n: number,
  state: ConversationState | null,
  minute: number | null,
): ThreadListItem => ({
  id: uuidOf(n),
  title: `Conversation ${n}`,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  forkable: true,
  forkedFrom: null,
  forkCount: 0,
  notificationLevel: null,
  pinned: false,
  sectionId: null,
  archivedAt: null,
  executor: null,
  state,
  stateAt:
    minute === null
      ? null
      : new Date(Date.UTC(2026, 11, 1, 9, minute)).toISOString(),
  answered: true,
  titleSetByHand: false,
  projectId: null,
});

/** Every page of `items`, following `nextCursor` until `null`: the ids of each page. */
function walk(items: ThreadListItem[], size: number): string[][] {
  const pages: string[][] = [];
  let cursor: AttentionCursor | undefined;
  for (;;) {
    const page = attentionPage(items, cursor, size);
    pages.push(page.threads.map((thread) => thread.id));
    if (page.nextCursor === null) return pages;
    cursor = decodeAttentionCursor(page.nextCursor);
  }
}

const MIXED = [
  item(1, 'failed', 50),
  item(2, 'new_answer', 10),
  item(3, 'working', null),
  item(4, 'waiting_for_you', 5),
  item(5, null, null),
  item(6, 'new_answer', 40),
  item(7, 'waiting_for_you', 30),
  item(8, 'failed', 20),
  // the same time as 2: the larger id first
  item(9, 'new_answer', 10),
];

// attention-push AC-10.4, AC-10.6, DC-3: groups in order, newest event first in a group, every row once across the
// pages, and the counts over the whole selection whatever the page size.
describe('the notification centre page', () => {
  it.each<{ name: string; size: number; pages: number[][] }>([
    {
      name: 'one page: groups in order, newest first, other states left out',
      size: 50,
      pages: [[7, 4, 6, 9, 2, 1, 8]],
    },
    {
      name: 'pages of two continue across group borders without a gap or a repeat',
      size: 2,
      pages: [[7, 4], [6, 9], [2, 1], [8]],
    },
    {
      name: 'a page ending on the last row has no next page',
      size: 7,
      pages: [[7, 4, 6, 9, 2, 1, 8]],
    },
  ])('$name', ({ size, pages }) => {
    expect(walk(MIXED, size)).toEqual(pages.map((ids) => ids.map(uuidOf)));
    expect(attentionPage(MIXED, undefined, size).counts).toEqual({
      waitingForYou: 2,
      newAnswer: 3,
      failed: 2,
    });
  });

  it('a cursor that is not one of the centre is 400 INVALID_CURSOR', () => {
    const listCursor = Buffer.from(
      JSON.stringify({ u: 1, i: uuidOf(1) }),
    ).toString('base64url');
    expect(() => decodeAttentionCursor(listCursor)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ errorCode: 'INVALID_CURSOR' }),
      }),
    );
  });
});
