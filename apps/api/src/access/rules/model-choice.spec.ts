import type { ModelVerdict } from '@overture-os/agents';
import type {
  ModelPrice,
  ModelRefusedReason,
  ProviderReadiness,
  ReasoningLevel,
} from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { modelChoiceRefusal } from './model-choice';

const PRICE: ModelPrice = {
  prices: {
    inputUsdPerMTok: 1,
    outputUsdPerMTok: 5,
    cacheWriteUsdPerMTok: 1.25,
    cacheReadUsdPerMTok: 0.1,
  },
  longContext: null,
};

/** An allowed verdict on a model with reasoning levels. */
const MARKED: ModelVerdict = {
  kind: 'allowed',
  price: PRICE,
  reasoningLevels: ['low', 'medium', 'high'],
  vision: false,
  pdfInput: false,
  maxOutputTokens: null,
  contextWindowTokens: null,
};

/** An allowed verdict on a model with an empty list of reasoning levels. */
const UNMARKED: ModelVerdict = {
  kind: 'allowed',
  price: PRICE,
  reasoningLevels: [],
  vision: false,
  pdfInput: false,
  maxOutputTokens: null,
  contextWindowTokens: null,
};

const refused = (
  reason: Exclude<ModelVerdict, { kind: 'allowed' }>['reason'],
) => ({ kind: 'refused', reason }) satisfies ModelVerdict;

// AC-02.4, AC-02.5, NFR-01: a refusal keeps its reason; model-catalogue AC-09.1, AC-18.5: the level is one of the
// model's levels, or `off` on a model without levels.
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
      'a model outside the grants',
      refused('model_not_allowed'),
      'ready',
      'off',
      'model_not_allowed',
    ],
    [
      'no model allowed at all',
      refused('no_models_allowed'),
      'ready',
      'off',
      'no_models_allowed',
    ],
    [
      'a model outside the catalogue',
      refused('model_not_connected'),
      'missing',
      'off',
      'model_not_connected',
    ],
    [
      'a spent quota',
      refused('quota_exhausted'),
      'ready',
      'high',
      'quota_exhausted',
    ],
    [
      'a disabled user',
      refused('owner_disabled'),
      'ready',
      'off',
      'owner_disabled',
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
