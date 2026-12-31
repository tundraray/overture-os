import { describe, expect, it } from 'vitest';

import { turnEndOf } from '../../../elements/activity-summary';

import { stepsFirst, turnPathOf } from './turn-chain';

const call = (artifact: Record<string, unknown>, toolName = 'search') => ({
  type: 'tool-call',
  toolName,
  artifact: {
    state: 'done',
    outcome: 'success',
    server: 'wiki',
    stepSeq: 7,
    ...artifact,
  },
});

const line = (name: string, data: Record<string, unknown> = {}) => ({
  type: 'data',
  name,
  data,
});

describe('turnPathOf', () => {
  it.each([
    ['reasoning', { type: 'reasoning' }, false, 'steps+reasoning'],
    ['general call row', call({}), false, 'steps'],
    ['call its record draws as a card', call({}), true, 'none'],
    // the approval gate decides whether a call waits under the chain or stands in it.
    [
      'waiting call',
      {
        ...call({ state: 'requested', outcome: null }),
        approval: { id: 'd1' },
      },
      false,
      'none',
    ],
    [
      'launch of its own step',
      call({ agentIds: ['a2'], stepSeq: 8 }, 'start_agent'),
      false,
      'launch-8',
    ],
    [
      'event that ended the turn',
      line('event', { event: 'interrupted' }),
      false,
      'none',
    ],
  ] as const)('%s', (_, part, alone, expected) => {
    const paths = {
      none: [],
      chain: ['group-chain'],
      steps: ['group-chain', 'group-steps'],
      'steps+reasoning': ['group-chain', 'group-steps', 'group-reasoning'],
      'launch-8': ['group-launch-8'],
    };

    expect(turnPathOf(part, alone)).toEqual(paths[expected]);
  });
});

describe('turnEndOf', () => {
  const running = call({ state: 'sending', outcome: null });
  const waiting = call({ state: 'awaiting_confirmation', outcome: null });

  it.each([
    [
      'a failed event that ends the turn gives the failed summary',
      { type: 'complete' },
      [call({}), line('event', { event: 'failed' })],
      'failed',
    ],
    [
      'a call waiting for the user alone gives the waiting summary',
      { type: 'complete' },
      [call({}), waiting],
      'waiting',
    ],
    [
      'a running call beside a waiting one gives the working summary',
      { type: 'complete' },
      [running, waiting],
      'running',
    ],
  ] as const)('%s', (_, status, parts, expected) => {
    expect(turnEndOf({ status, parts })).toBe(expected);
  });
});

// A turn is one chain at the top and its text below: reasoning and calls of every step join the chain, the texts and
// the results they drew keep their order. Catches a second chain between two texts, and a card moved out of its place in the text.
describe('stepsFirst', () => {
  it('puts every step first and keeps the order of the rest', () => {
    const parts = [
      { type: 'reasoning', id: 'r1' },
      { type: 'text', id: 't1', intermediate: true },
      { ...call({}), id: 'card' },
      { type: 'reasoning', id: 'r2' },
      { ...call({}), id: 'row' },
      { type: 'text', id: 't2' },
    ];

    expect(
      stepsFirst(parts, (part) => turnPathOf(part, part.id === 'card')).map(
        (part) => part.id,
      ),
    ).toEqual(['r1', 'r2', 'row', 't1', 'card', 't2']);
  });
});
