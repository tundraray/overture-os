import { describe, expect, it } from 'vitest';
import { markItemsOf } from '@overture-os/client';

// AC-15.3, AC-15.7: the mark items a row's menu shows, and so the rows a mark of the selection panel applies to.
describe('markItemsOf', () => {
  it.each([
    ['a new answer', 'new_answer', true, false, { read: true, unread: false }],
    ['a failed turn', 'failed', true, false, { read: true, unread: false }],
    [
      'a failed first turn, no answer yet',
      'failed',
      false,
      false,
      { read: false, unread: false },
    ],
    ['a read answer', null, true, false, { read: false, unread: true }],
    ['no answer yet', null, false, false, { read: false, unread: false }],
    ['a running turn', 'working', true, false, { read: false, unread: false }],
    [
      'a question to the user',
      'waiting_for_you',
      true,
      false,
      { read: false, unread: false },
    ],
    [
      'a new answer on screen',
      'new_answer',
      true,
      true,
      { read: false, unread: false },
    ],
    [
      'a read answer on screen',
      null,
      true,
      true,
      { read: false, unread: false },
    ],
  ] as const)('%s', (_, state, answered, onScreen, expected) => {
    expect(markItemsOf({ state, answered, onScreen })).toEqual(expected);
  });
});
