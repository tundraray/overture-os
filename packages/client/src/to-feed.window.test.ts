import { describe, expect, it } from 'vitest';

import { conversationView, historyEntry } from '@overture-os/contracts/testing';

import { feedMessages } from './testing';
import { feedViewOf, lacksTask, newDividerSeq, windowStartOf } from './to-feed';

// A window of a long conversation: an answer, the user's own message, an answer; no task entry.
const entries = [
  historyEntry({ kind: 'model_answer', seq: 50 }),
  historyEntry({ kind: 'user_message', seq: 51 }),
  historyEntry({ kind: 'model_answer', seq: 52 }),
];

describe('the feed build - partial history window', () => {
  it.each([
    {
      name: 'a window whose «seen» mark lies above it',
      hasOlder: true,
      seenThroughSeq: 40,
      lacksTask: false,
      divider: null,
    },
    {
      name: 'a window that holds the «seen» mark',
      hasOlder: true,
      seenThroughSeq: 50,
      lacksTask: false,
      divider: 52,
    },
    {
      name: 'the start of the history',
      hasOlder: false,
      seenThroughSeq: 40,
      lacksTask: true,
      divider: 50,
    },
  ])('$name', (row) => {
    const view = feedViewOf(
      conversationView({
        entries,
        hasOlder: row.hasOlder,
        seenThroughSeq: row.seenThroughSeq,
      }),
    );

    const messages = feedMessages(view);

    expect(lacksTask(view)).toBe(row.lacksTask);

    expect(messages.map((message) => message.id)).toEqual([
      'turn-50',
      'seq-51',
      'turn-51',
    ]);

    expect(
      newDividerSeq(
        messages,
        { afterSeq: row.seenThroughSeq, throughSeq: 52 },
        windowStartOf(view),
      ),
    ).toBe(row.divider);
  });
});
