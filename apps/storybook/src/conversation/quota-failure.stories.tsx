import preview from '#.storybook/preview';

import { FIXTURE_TIME, PLAIN_MY_MODEL } from '@overture-os/contracts/testing';

import { QuotaFailureLine } from '@ui/elements/quota-failure';

const ROW = {
  ...PLAIN_MY_MODEL,
  model: 'anthropic/claude-sonnet-4-5',
  name: 'Claude Sonnet 4.5',
  unavailableReason: null,
  spentUsd: 20.04,
  quotaUsd: 20,
  remainingUsd: 0,
  exhausted: true,
};

const meta = preview.meta({
  title: 'Blocks/Chat notices/Quota failure',
  component: QuotaFailureLine,
  args: { at: FIXTURE_TIME, row: ROW, month: '2026-10', settled: true },
  parameters: {
    docs: {
      description: {
        component: [
          "The failure of a reply that used up the month's quota.",
          '',
          '- The amounts show only while they are the ones the agent hit: the same month and a quota still spent. Otherwise the line reads without them.',
          '- The line is announced politely where it stands, once the read of the amounts has ended.',
        ].join('\n'),
      },
    },
  },
});

export const WithAmounts = meta.story();
export const WithoutAmounts = meta.story({ args: { row: null } });
export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
