import { expect, it } from 'vitest';

import { standsAlone } from './feed-widgets';

// The model may call any name: one that every object has once took the whole chat screen down.
it.each(['constructor', 'toString', '__proto__'])(
  'a call of a tool named %s is a general call row',
  (toolName) => {
    const call = {
      type: 'tool-call',
      toolCallId: 'c1',
      toolName,
      args: {},
      argsText: '{}',
    } as Parameters<typeof standsAlone>[1];

    expect(standsAlone({}, call, 'thread')).toBe(false);
  },
);
