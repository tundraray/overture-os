import { describe, expect, it } from 'vitest';
import {
  chainCountsOf,
  chainDurationOf,
  goingStepOf,
  turnEndOf,
  stepsFirst,
  turnPathOf,
} from './turn-chain';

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

// chat-aui-model DD §KD-2: which group of the turn's message each part joins.
describe('turnPathOf', () => {
  it.each([
    ['reasoning', { type: 'reasoning' }, false, 'steps+reasoning'],
    ['intermediate text', { type: 'text', intermediate: true }, false, 'none'],
    ['final answer', { type: 'text' }, false, 'none'],
    ['general call row', call({}), false, 'steps'],
    ['call its record draws as a card', call({}), true, 'none'],
    // chat-aui-model FR-10, FR-12: the approval gate decides whether a call waits under the chain or stands in it.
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
      'answered call the feed has not re-read',
      {
        ...call({ state: 'awaiting_confirmation', outcome: null }),
        approval: { id: 'd1', approved: true },
      },
      false,
      'steps',
    ],
    [
      'call that ended without an answer',
      {
        ...call({ state: 'requested', outcome: null }),
        approval: { id: 'd1', resolution: 'cancelled' },
      },
      false,
      'steps',
    ],
    [
      'launch of its own step',
      call({ agentIds: ['a2'], stepSeq: 8 }, 'start_agent'),
      false,
      'launch-8',
    ],
    [
      'refused launch',
      call({ outcome: 'refused' }, 'start_agent'),
      false,
      'steps',
    ],
    ['source', { type: 'source' }, false, 'steps'],
    ['file save_file saved', { type: 'file' }, false, 'none'],
    ['report document outside a launch', line('document'), false, 'none'],
    [
      "document of its step's launch",
      line('document', { documentId: 1, stepSeq: 8 }),
      false,
      'launch-8',
    ],
    ['test run card', line('test-run-card'), false, 'none'],
    ['training round line', line('training-round'), false, 'none'],
    [
      'event inside the turn',
      line('event', { event: 'continued' }),
      false,
      'steps',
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

// UXRD TL-02, MC-1; run-activity.md «Готово», «С ошибками»: what the chain's summary counts.
describe('chainCountsOf', () => {
  it.each([
    [
      'a tool error and a lost server are failed; a refusal is not',
      [
        call({ outcome: 'tool_error' }),
        call({ outcome: 'transport_failure' }),
        call({ outcome: 'refused' }),
      ],
      { calls: 3, failed: 2, steps: 3, thoughtOnly: false },
    ],
    [
      'reasoning parts next to each other are one step, sources none',
      [
        { type: 'reasoning' },
        { type: 'reasoning' },
        call({}),
        { type: 'source' },
        { type: 'source' },
      ],
      { calls: 1, failed: 0, steps: 2, thoughtOnly: false },
    ],
    [
      'a line between reasoning parts is a step of its own',
      [{ type: 'reasoning' }, line('answer-refused'), { type: 'reasoning' }],
      { calls: 0, failed: 0, steps: 3, thoughtOnly: false },
    ],
    [
      'a call and its results are one step (KD-2)',
      [call({}), { type: 'file' }, line('document')],
      { calls: 1, failed: 0, steps: 1, thoughtOnly: false },
    ],
    [
      'reasoning alone reads «Thought»',
      [{ type: 'reasoning' }],
      { calls: 0, failed: 0, steps: 1, thoughtOnly: true },
    ],
  ] as const)('%s', (_, parts, expected) => {
    expect(chainCountsOf(parts)).toEqual(expected);
  });
});

// UXRD TL-02, DD §KD-6: the chain's «Worked» time is the same live and after a reload, which loses the reasoning's time.
describe('chainDurationOf', () => {
  const timed = (startedAt: number, completedAt: number) => ({
    ...call({}),
    timing: { startedAt, completedAt },
  });
  const liveReasoning = {
    type: 'reasoning',
    timing: { startedAt: 0, completedAt: 1500 },
  };

  it.each([
    [
      'from the turn start to the last call end',
      { streamStartTime: 1000, totalStreamTime: 9000 },
      3000,
    ],
    // Counting the reasoning would start at 0 live (4000) and at the first call after a reload (2000).
    [
      'without a turn start: from the first call, not the reasoning',
      undefined,
      2000,
    ],
  ] as const)('%s', (_, turn, expected) => {
    expect({
      live: chainDurationOf(
        [liveReasoning, timed(2000, 3000), timed(3500, 4000)],
        turn,
      ),
      reload: chainDurationOf(
        [{ type: 'reasoning' }, timed(2000, 3000), timed(3500, 4000)],
        turn,
      ),
    }).toEqual({ live: expected, reload: expected });
  });
});

// UXRD TL-02, MC-1: the step the going summary names; agents are none of its steps.
describe('goingStepOf', () => {
  const running = call({ state: 'sending', outcome: null }, 'read_page');
  const waiting = call(
    { state: 'awaiting_confirmation', outcome: null },
    'create_ticket',
  );

  it.each([
    [
      'a running call is named beside a waiting one',
      [running, waiting],
      'read_page',
    ],
    ['a waiting call alone names no step', [waiting], null],
  ] as const)('%s', (_, chainParts, expected) => {
    expect(goingStepOf(chainParts)?.toolName ?? null).toBe(expected);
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
      'a call waiting for the user while the turn streams gives the waiting summary',
      { type: 'running' },
      [waiting],
      'waiting',
    ],
    [
      'a running call beside a waiting one gives the working summary',
      { type: 'complete' },
      [running, waiting],
      'running',
    ],
    [
      'a running turn without a waiting call gives the working summary',
      { type: 'running' },
      [running],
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
