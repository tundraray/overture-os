import { describe, expect, it } from 'vitest';

import {
  markItemsOf,
  messageRecipientsOf,
  type ThreadListEntry,
} from './history-selection';

const row = (
  id: string,
  { training = false, created = true } = {},
): ThreadListEntry => ({
  id,
  remoteId: created ? id : undefined,
  title: id,
  activityAt: 0,
  forkable: !training,
  origin: null,
  executor: null,
  state: null,
  answered: false,
  titleSetByHand: false,
  projectId: null,
  notificationLevel: null,
});

// A message must never reach a trainer or a conversation the server does not have yet.
describe('messageRecipientsOf', () => {
  it.each([
    {
      name: 'chats and training conversations',
      entries: [row('a'), row('b', { training: true }), row('c')],
      ids: ['a', 'c'],
      trainings: 1,
    },
    {
      name: 'training conversations only',
      entries: [row('a', { training: true }), row('b', { training: true })],
      ids: [],
      trainings: 2,
    },
    {
      name: 'rows still being created',
      entries: [
        row('a', { created: false }),
        row('b', { training: true, created: false }),
        row('c'),
      ],
      ids: ['c'],
      trainings: 0,
    },
  ])('$name', ({ entries, ids, trainings }) => {
    const selected = messageRecipientsOf(entries);

    expect(selected.recipients.map((recipient) => recipient.id)).toEqual(ids);
    expect(selected.trainings).toBe(trainings);
  });
});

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
