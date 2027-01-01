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
  ])('%s', (_, parts, expected) => {
    expect(summaryOf(parts)).toEqual(expected);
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
  ])('%s', (_, parts, expected) => {
    expect(summaryOf(parts, { end: 'running' }).text).toBe(expected);
  });
});
