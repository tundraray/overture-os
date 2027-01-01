import { describe, expect, it } from 'vitest';

import { messageRecipientsOf, type ThreadListEntry } from './history-selection';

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
