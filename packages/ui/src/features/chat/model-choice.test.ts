import { describe, expect, it } from 'vitest';

import { pickerPlace, type PickerPlace } from './model-choice';

describe('pickerPlace', () => {
  const thread = { kind: 'thread' } as const;
  const agent = { kind: 'agent' } as const;

  it.each<[string, Parameters<typeof pickerPlace>[0], PickerPlace]>([
    ['the view is not read yet', { view: null }, 'skeleton'],
    ['there is no feed store', null, 'none'],
    ['the view has no chat (a sub-agent)', { view: agent }, 'none'],
    ['the view has a chat', { view: thread }, 'button'],
  ])('%s', (_, feed, expected) => {
    expect(pickerPlace(feed)).toBe(expected);
  });
});
