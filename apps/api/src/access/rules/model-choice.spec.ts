import { describe, expect, it } from 'vitest';

import type { ModelVerdict } from '@overture-os/agents';
import type {
  ModelRefusedReason,
  ProviderReadiness,
  ReasoningLevel,
} from '@overture-os/contracts';
import { FIXTURE_PRICE } from '@overture-os/contracts/testing';

import { modelChoiceRefusal } from './model-choice';

/** An allowed verdict on a model with reasoning levels. */
const MARKED: ModelVerdict = {
  kind: 'allowed',
  price: FIXTURE_PRICE,
  reasoningLevels: ['low', 'medium', 'high'],
  vision: false,
  pdfInput: false,
  maxOutputTokens: null,
  contextWindowTokens: null,
};

/** An allowed verdict on a model with an empty list of reasoning levels. */
const UNMARKED: ModelVerdict = {
  kind: 'allowed',
  price: FIXTURE_PRICE,
  reasoningLevels: [],
  vision: false,
  pdfInput: false,
  maxOutputTokens: null,
  contextWindowTokens: null,
};

const refused = (
  reason: Exclude<ModelVerdict, { kind: 'allowed' }>['reason'],
) => ({ kind: 'refused', reason }) satisfies ModelVerdict;

describe('modelChoiceRefusal', () => {
  it.each<
    [
      string,
      ModelVerdict,
      ProviderReadiness,
      ReasoningLevel,
      ModelRefusedReason | null,
    ]
  >([
    [
      "a refused verdict, before the provider's reason",
      refused('model_not_connected'),
      'missing',
      'off',
      'model_not_connected',
    ],
    ['a disabled provider', MARKED, 'disabled', 'off', 'provider_disabled'],
    [
      'a provider without its key',
      MARKED,
      'key_missing',
      'off',
      'provider_key_missing',
    ],
    ['a missing provider', MARKED, 'missing', 'off', 'provider_missing'],
    [
      'a level above off on a model with no reasoning levels',
      UNMARKED,
      'ready',
      'medium',
      'reasoning_not_supported',
    ],
    ['off on a model with no reasoning levels', UNMARKED, 'ready', 'off', null],
    [
      'a level the reasoning model does not have',
      MARKED,
      'ready',
      'max',
      'reasoning_not_supported',
    ],
    [
      'off on a model with reasoning levels',
      MARKED,
      'ready',
      'off',
      'reasoning_not_supported',
    ],
    ['a level on a model with reasoning levels', MARKED, 'ready', 'high', null],
  ])('%s', (_, verdict, readiness, reasoning, expected) => {
    expect(modelChoiceRefusal({ verdict, readiness, reasoning })).toBe(
      expected,
    );
  });
});
