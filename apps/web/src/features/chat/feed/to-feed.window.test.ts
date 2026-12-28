// live-feed / web - the feed build over a window that does not start at the first entry (pure function, no React).
// Design Doc: docs/features/live-feed/design-web.md (KD-3).
// PRD: docs/features/live-feed/prd.md (AC-07.2).
// Generated: 2026-11-28 | Part: web | Test type: Unit (provenAt: unit)
//
// One table: the three conditions of live-feed KD-3 are one rule - "something older than the window exists".

import { describe, expect, it } from 'vitest';

import { feedMessages } from '@/test/feed-messages';
import { historyEntry } from '@overture-os/contracts/testing';
import { conversationView } from '@/test/fixtures';

import { feedViewOf, lacksTask, newDividerSeq, windowStartOf } from './to-feed';

// A window of a long conversation: an answer, the user's own message, an answer; no task entry.
const entries = [
  historyEntry({ kind: 'model_answer', seq: 50 }),
  historyEntry({ kind: 'user_message', seq: 51 }),
  historyEntry({ kind: 'model_answer', seq: 52 }),
];

describe('the feed build - partial history window', () => {
  // AC: AC-07.2 "given more unread than fits, then the feed stands on the last entries, and the divider is found in the earlier entries."
  // Catches: a divider on the first reply of the window while the first unread lies above it; the first message text
  //   shown as the refusal text of a send in a long conversation.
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
