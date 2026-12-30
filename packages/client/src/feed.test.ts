import { describe, expect, it } from 'vitest';

import { isOwnTextMessage } from './feed';

describe('isOwnTextMessage', () => {
  const own = { tools: [], schedule: null, files: [] };
  const schedule = { scheduleId: 's1', name: 'Summary', manual: false };

  // The arrow up and the star skip a schedule's message, a message without text and the start
  // message of a tracker task's conversation.
  it.each([
    {
      name: 'an own message with text',
      custom: { kind: 'user', ...own },
      text: 'Find the errors',
      tracked: false,
      expected: true,
    },
    {
      name: "a schedule's message",
      custom: { kind: 'user', ...own, schedule },
      text: 'Summary',
      tracked: false,
      expected: false,
    },
    {
      name: 'a message of files alone',
      custom: { kind: 'user', ...own },
      text: ' \n',
      tracked: false,
      expected: false,
    },
    {
      name: "the task of a tracker task's conversation",
      custom: { kind: 'task', ...own },
      text: 'Fix the login page',
      tracked: true,
      expected: false,
    },
    {
      name: 'the task of a conversation without a tracker task',
      custom: { kind: 'task', ...own },
      text: 'Fix the login page',
      tracked: false,
      expected: true,
    },
    {
      name: "an own message in a tracker task's conversation",
      custom: { kind: 'user', ...own },
      text: 'And the sign-up page',
      tracked: true,
      expected: true,
    },
  ])('$name', ({ custom, text, tracked, expected }) => {
    expect(isOwnTextMessage({ text, custom }, tracked)).toBe(expected);
  });
});
