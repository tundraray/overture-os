import { describe, expect, it, vi } from 'vitest';

import { render, screen } from '../test-support';

import { ActivitySummary, type TurnEnd } from './activity-summary';

type Parts = Parameters<typeof ActivitySummary>[0]['parts'];
type TurnTiming = Parameters<typeof ActivitySummary>[0]['turnTiming'];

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

const line = (name: string) => ({ type: 'data', name, data: {} });

/** The summary of a closed chain: its button, which one step alone hides and holds open. */
function summaryOf(
  parts: Parts,
  { end = 'done', turnTiming }: { end?: TurnEnd; turnTiming?: TurnTiming } = {},
) {
  const { unmount } = render(
    <ActivitySummary
      parts={parts}
      end={end}
      turnTiming={turnTiming}
      thought={null}
      open={false}
      setOpen={vi.fn()}
    >
      {null}
    </ActivitySummary>,
  );

  const button = screen.getByRole('button');

  const summary = {
    text: button.getAttribute('aria-label') ?? button.textContent,
    single: button.getAttribute('aria-expanded') === 'true',
  };

  unmount();
  return summary;
}

// Catches: a refusal counted as a failure, a result counted as a step, or one step hidden behind a summary.
describe('the summary counts the calls, the failures and the steps', () => {
  it.each<[string, Parts, { text: string; single: boolean }]>([
    [
      'a tool error, a lost server and an unknown outcome are failed; a refusal is not',
      [
        call({ outcome: 'tool_error' }),
        call({ outcome: 'transport_failure' }),
        call({ outcome: 'unknown' }),
        call({ outcome: 'refused' }),
      ],
      { text: '4 tool calls · 3 failed', single: false },
    ],
    [
      'reasoning parts next to each other are one step, sources none',
      [
        { type: 'reasoning' },
        { type: 'reasoning' },
        { type: 'source' },
        { type: 'source' },
      ],
      { text: '', single: true },
    ],
    [
      'reasoning and a call are two steps',
      [{ type: 'reasoning' }, call({})],
      { text: '1 tool call', single: false },
    ],
    [
      'a line between reasoning parts is a step of its own',
      [{ type: 'reasoning' }, line('answer-refused')],
      { text: '', single: false },
    ],
    [
      'a call and its results are one step',
      [call({}), { type: 'file' }, line('document')],
      { text: '1 tool call', single: true },
    ],
  ])('%s', (_, parts, expected) => {
    expect(summaryOf(parts)).toEqual(expected);
  });
});

// Catches: a time that changes when the page is read again.
describe('the time of a chain is the same live and after a reload', () => {
  const timed = (startedAt: number, completedAt: number) => ({
    ...call({}),
    timing: { startedAt, completedAt },
  });

  const calls = [timed(2000, 3000), timed(3500, 4000)];

  const liveReasoning = {
    type: 'reasoning',
    timing: { startedAt: 0, completedAt: 1500 },
  };

  it.each([
    [
      'from the turn start to the last call end',
      { streamStartTime: 1000, totalStreamTime: 9000 },
      'Worked for 3 s · 2 tool calls',
    ],
    // Counting the reasoning would start at 0 live (4 s) and at the first call after a reload (2 s).
    [
      'without a turn start: from the first call, not the reasoning',
      undefined,
      'Worked for 2 s · 2 tool calls',
    ],
  ])('%s', (_, turnTiming, expected) => {
    expect({
      live: summaryOf([liveReasoning, ...calls], { turnTiming }).text,
      reload: summaryOf([{ type: 'reasoning' }, ...calls], { turnTiming }).text,
    }).toEqual({ live: expected, reload: expected });
  });
});

// Catches: the going summary naming a call that waits for the user.
describe('the going summary names the running call', () => {
  const running = call({ state: 'sending', outcome: null }, 'read_page');

  const waiting = call(
    { state: 'awaiting_confirmation', outcome: null },
    'create_ticket',
  );

  it.each([
    [
      'a running call is named beside a waiting one',
      [running, waiting],
      'Working · read_page',
    ],
    ['a waiting call alone names no step', [waiting], 'Working'],
  ])('%s', (_, parts, expected) => {
    expect(summaryOf(parts, { end: 'running' }).text).toBe(expected);
  });
});
