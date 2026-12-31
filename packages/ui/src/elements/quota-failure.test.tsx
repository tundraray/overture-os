import { describe, expect, it } from 'vitest';

import { render, screen } from '../test-support';

import { QuotaFailureLine } from './quota-failure';

const SONNET = {
  model: 'anthropic/claude-sonnet-5-5',
  name: 'Sonnet',
  unavailableReason: null,
  spentUsd: 100.4,
  quotaUsd: 100,
  remainingUsd: 0,
  exhausted: true,
  reasoningLevels: [],
  vision: false,
  toolCalling: true,
  contextWindowTokens: null,
  description: null,
  main: false,
};

// Red if the line shows other amounts than the ones the agent hit, or none of the two texts.
describe('QuotaFailureLine', () => {
  it.each([
    [
      'the spend and the quota of the model',
      SONNET,
      'Failed: Sonnet quota used up — $100.40 of $100 for November',
    ],
    ['no amounts without the row', null, 'Failed: quota used up'],
  ])('%s', (_, row, expected) => {
    render(
      <QuotaFailureLine
        at="2026-11-20T14:25:00.000Z"
        row={row}
        month="2026-11"
        settled={false}
      />,
    );

    expect(screen.getByText(expected, { exact: false })).toBeVisible();
  });
});
