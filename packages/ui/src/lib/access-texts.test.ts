import { describe, expect, it } from 'vitest';

import type { MyModel, MyModels } from '@overture-os/contracts';

import { quotaRowOf } from '../elements/quota-failure';

import { quotaResetDay, quotaWarningOf } from './access-texts';

const SONNET: MyModel = {
  model: 'anthropic/claude-sonnet-5-5',
  name: 'Sonnet',
  unavailableReason: null,
  spentUsd: 100.4,
  quotaUsd: 100,
  remainingUsd: 0,
  exhausted: true,
  reasoningLevels: [],
  toolCalling: true,
  description: null,
  main: false,
};

describe('access texts', () => {
  // the amounts come from the row of the event's model only while it is the same month and the quota is still spent.
  it.each([
    {
      name: 'same model, month, exhausted',
      at: '2026-11-20T14:25:00.000Z',
      row: SONNET,
      expected: SONNET,
    },
    {
      name: 'the event is from another month',
      at: '2026-10-31T23:59:00.000Z',
      row: SONNET,
      expected: null,
    },
    {
      name: 'the quota was raised since',
      at: '2026-11-20T14:25:00.000Z',
      row: { ...SONNET, quotaUsd: 200, remainingUsd: 99.6, exhausted: false },
      expected: null,
    },
    {
      name: 'the model is no longer allowed',
      at: '2026-11-20T14:25:00.000Z',
      row: null,
      expected: null,
    },
  ])('quotaRowOf: $name', ({ at, row, expected }) => {
    const models: MyModels = {
      month: '2026-11',
      models: row === null ? [] : [row],
      startModel: null,
    };

    expect(quotaRowOf(models, 'anthropic/claude-sonnet-5-5', at)).toEqual(
      expected,
    );
  });

  // the composer's quota line shows from a tenth of the quota left down, and used up.
  it.each([
    {
      name: 'a tenth left',
      remainingUsd: 2,
      exhausted: false,
      quotaUsd: 20,
      expected: 'low',
    },
    {
      name: 'more than a tenth left',
      remainingUsd: 2.01,
      exhausted: false,
      quotaUsd: 20,
      expected: null,
    },
    {
      name: 'used up',
      remainingUsd: 0,
      exhausted: true,
      quotaUsd: 20,
      expected: 'usedUp',
    },
    {
      name: 'no limit',
      remainingUsd: null,
      exhausted: false,
      quotaUsd: null,
      expected: null,
    },
  ])(
    'quotaWarningOf: $name',
    ({ remainingUsd, exhausted, quotaUsd, expected }) => {
      expect(
        quotaWarningOf({
          ...SONNET,
          spentUsd: 18,
          remainingUsd,
          exhausted,
          quotaUsd,
        }),
      ).toBe(expected);
    },
  );

  // the quota resets on the first of the next month by UTC, whatever the viewer's local day is.
  it.each([
    {
      // Already December in the test time zone (Europe/Berlin), still November by UTC.
      name: 'the last half hour of a UTC month',
      now: '2026-11-30T23:30:00Z',
      expected: '2026-12-01',
    },
  ])('quotaResetDay: $name', ({ now, expected }) => {
    expect(quotaResetDay(new Date(now))).toBe(expected);
  });
});
