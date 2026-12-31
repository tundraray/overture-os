import { describe, expect, it } from 'vitest';

import { isOwnTextMessage } from './feed';

describe('isOwnTextMessage', () => {
  const own = { tools: [], files: [] };

  // The arrow up and the star skip a message a task sent at its time and a message without text.
  it.each([
    {
      name: 'an own message with text',
      custom: { kind: 'user', ...own },
      text: 'Find the errors',
      expected: true,
    },
    {
      name: 'a message a task sent at its time',
      custom: { kind: 'user', ...own, trackerTaskId: 't1' },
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
