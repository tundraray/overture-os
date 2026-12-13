import { describe, expect, it } from 'vitest';
import type { MyModel, MyModels } from '@overture-os/contracts';
import { PLAIN_MY_MODEL } from '@/test/fixtures';
import { testFormatter, testTranslator } from '@/test/intl';

// Intl separates a Russian amount and its currency sign with U+00A0.
import {
  quotaFailureText,
  quotaResetDay,
  quotaRowOf,
  quotaWarningOf,
  refusalText,
  replyFailureText,
} from '@/features/account/access-texts';

const t = testTranslator('errors');

const SONNET: MyModel = {
  model: 'anthropic/claude-sonnet-5-5',
  name: 'Sonnet',
  unavailableReason: null,
  spentUsd: 100.4,
  quotaUsd: 100,
  remainingUsd: 0,
  exhausted: true,
  ...PLAIN_MY_MODEL,
};

describe('access texts (MC-10, MC-11, MC-14, QS-01)', () => {
  // AC-20.2, AC-16.3, AC-22.1, i18n AC-05.1: each known reason reads its own catalogue phrase, never «platform error»
  // or a message key; the quota failure names model, spend, quota and month.
  it.each([
    {
      where: 'refusal',
      text: refusalText(t, 'no_access', null),
      expected: 'No access to the tool',
    },
    {
      where: 'refusal',
      text: refusalText(t, 'model_not_allowed', 'anthropic/claude-sonnet-5-5'),
      expected: 'Model not allowed: Sonnet',
    },
    {
      where: 'refusal',
      text: refusalText(t, 'model_not_connected', 'anthropic/claude-opus-5-5'),
      expected: 'Model not connected: Opus',
    },
    {
      where: 'refusal without the model argument',
      text: refusalText(t, 'model_not_allowed', null),
      expected: 'Model not allowed',
    },
    {
      where: 'refusal of MC-22',
      text: refusalText(t, 'depth_limit', null),
      expected: 'Nesting limit reached',
    },
    {
      where: 'refusal of the library outside its line',
      text: refusalText(t, 'record_unavailable', null),
      expected: "The agent or deep agent isn't available",
    },
    {
      where: 'chat reply error',
      text: replyFailureText(
        t,
        'model_not_allowed',
        'anthropic/claude-sonnet-5-5',
      ),
      expected:
        "You aren't allowed the Sonnet model. Contact your Overture OS administrator.",
    },
    {
      where: 'chat reply error',
      text: replyFailureText(
        t,
        'model_not_connected',
        'anthropic/claude-opus-5-5',
      ),
      expected:
        "The Opus model isn't connected. Contact your Overture OS administrator.",
    },
    {
      where: 'chat reply error',
      text: replyFailureText(
        t,
        'no_models_allowed',
        'anthropic/claude-sonnet-5-5',
      ),
      expected:
        'No model is allowed for you. Contact your Overture OS administrator.',
    },
    {
      where: 'chat reply error',
      text: replyFailureText(t, 'model_error', 'anthropic/claude-sonnet-5-5'),
      expected: "Couldn't get a reply.",
    },
    // model-catalogue MK-09, MC-8: the reply error block has no model and still reads the model reason.
    {
      where: 'chat reply error without the model',
      text: replyFailureText(t, 'model_disabled', null),
      expected: 'The model is off. Contact your Overture OS administrator.',
    },
    // model-providers AC-09.1–AC-09.5, AC-04.2, MC-11: each provider reason of the root is its own reply error.
    {
      where: 'chat reply error',
      text: replyFailureText(
        t,
        'provider_missing',
        'anthropic/claude-haiku-5-5',
      ),
      expected:
        "The Haiku model's provider isn't set up. Contact your Overture OS administrator.",
    },
    {
      where: 'chat reply error',
      text: replyFailureText(
        t,
        'provider_disabled',
        'anthropic/claude-haiku-5-5',
      ),
      expected:
        "The Haiku model's provider is turned off. Contact your Overture OS administrator.",
    },
    {
      where: 'chat reply error',
      text: replyFailureText(
        t,
        'provider_key_missing',
        'anthropic/claude-haiku-5-5',
      ),
      expected:
        "The Haiku model's provider has no key. Contact your Overture OS administrator.",
    },
    {
      where: 'chat reply error',
      text: replyFailureText(
        t,
        'provider_key_rejected',
        'anthropic/claude-haiku-5-5',
      ),
      expected:
        "The Haiku model's provider rejected the key. Contact your Overture OS administrator.",
    },
    {
      where: 'chat reply error',
      text: replyFailureText(
        t,
        'provider_unavailable',
        'anthropic/claude-haiku-5-5',
      ),
      expected:
        "The Haiku model's provider isn't responding. Try again later or choose another model.",
    },
    {
      where: 'chat reply error',
      text: replyFailureText(
        t,
        'provider_tools_rejected',
        'anthropic/claude-haiku-5-5',
      ),
      expected:
        "The Haiku model's provider didn't accept the tool descriptions. Contact your Overture OS administrator.",
    },
    {
      where: 'quota failure line',
      text: quotaFailureText(t, testFormatter(), SONNET, '2026-11'),
      expected: 'Failed: Sonnet quota used up — $100.40 of $100 for November',
    },
    {
      where: 'quota failure line without the row',
      text: quotaFailureText(t, testFormatter(), null, '2026-11'),
      expected: 'Failed: quota used up',
    },
  ])('$where reads «$expected»', ({ text, expected }) => {
    expect(text).toBe(expected);
  });

  // QS-01: the amounts come from the row of the event's model only while it is the same month and the quota is still spent.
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

  // chat-elements AC-08.1, AC-08.4: the composer's quota line shows from a tenth of the quota left down, and used up.
  it.each([
    {
      name: 'a tenth left',
      remainingUsd: 2,
      exhausted: false,
      quotaUsd: 20,
      expected: 'low',
    },
    {
      name: 'less than a tenth left',
      remainingUsd: 1.2,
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

  // AC-08.3: the quota resets on the first of the next month by UTC, whatever the viewer's local day is.
  it.each([
    {
      name: 'mid-December',
      now: '2026-12-15T12:00:00Z',
      expected: '2027-01-01',
    },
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
