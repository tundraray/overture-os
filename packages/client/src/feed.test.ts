import { describe, expect, it } from 'vitest';

import { isOwnTextMessage } from './feed';

describe('isOwnTextMessage', () => {
  const own = { tools: [], schedule: null, files: [] };
  const schedule = { scheduleId: 's1', name: 'Summary', manual: false };

  // The arrow up and the star skip a schedule's message and a message without text.
  it.each([
    {
      name: 'an own message with text',
      custom: { kind: 'user', ...own },
      text: 'Find the errors',
      expected: true,
    },
    {
      name: "a schedule's message",
      custom: { kind: 'user', ...own, schedule },
      text: 'Summary',
      expected: false,
    },
    {
      name: 'a message of files alone',
      custom: { kind: 'user', ...own },
      text: ' \n',
      expected: false,
    },
    {
      name: 'the first message of a conversation',
      custom: { kind: 'task', ...own },
      text: 'Fix the login page',
      expected: true,
    },
  ])('$name', ({ custom, text, expected }) => {
    expect(isOwnTextMessage({ text, custom })).toBe(expected);
  });
});
