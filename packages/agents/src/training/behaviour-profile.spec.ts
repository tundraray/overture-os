import { describe, expect, it } from 'vitest';

import { behaviourProfile, type ProfiledCall } from './behaviour-profile';

const call = (
  conversation: string,
  args: unknown,
  tool = 'get_logs',
): ProfiledCall => ({
  conversation,
  callId: `${conversation}-${JSON.stringify(args)}`,
  tool,
  server: 'billing',
  args,
  chars: 10,
});

// Catches: repeated calls with the same arguments not named or miscounted, different arguments merged into one
// repeat, the same arguments in another key order counted apart, calls of two runs merged into one repeat.
describe('behaviourProfile repeated calls', () => {
  it.each<[string, ProfiledCall[], { conversation: string; times: number }[]]>([
    [
      'three same calls in one run are one repeat of 3',
      [call('a', { day: 1 }), call('a', { day: 1 }), call('a', { day: 1 })],
      [{ conversation: 'a', times: 3 }],
    ],
    [
      'different arguments are not a repeat',
      [call('a', { day: 1 }), call('a', { day: 2 })],
      [],
    ],
    [
      'the same arguments in another key order are a repeat',
      [
        call('a', { day: 1, account: 'x' }),
        call('a', { account: 'x', day: 1 }),
      ],
      [{ conversation: 'a', times: 2 }],
    ],
    [
      'the same call in two runs is not a repeat',
      [call('a', { day: 1 }), call('b', { day: 1 })],
      [],
    ],
    [
      'another tool with the same arguments is not a repeat',
      [call('a', { day: 1 }), call('a', { day: 1 }, 'get_bills')],
      [],
    ],
  ])('%s', (_, calls, expected) => {
    const { repeatedCalls } = behaviourProfile(calls, []);

    expect(
      repeatedCalls.map(({ conversation, times }) => ({ conversation, times })),
    ).toEqual(expected);
  });
});
