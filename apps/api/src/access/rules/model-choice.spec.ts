import type { ModelVerdict, ProviderReadiness } from '@overture-os/agents';
import type {
  ModelRefusedReason,
  ReasoningLevel,
} from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { modelChoiceRefusal } from './model-choice';

const PRICE = {
  inputUsdPerMTok: 1,
  outputUsdPerMTok: 5,
  cacheWriteUsdPerMTok: 1.25,
  cacheReadUsdPerMTok: 0.1,
};

/** An allowed verdict on a model the catalogue marks as reasoning. */
const MARKED: ModelVerdict = {
  kind: 'allowed',
  price: PRICE,
  reasoning: true,
  vision: false,
};

/** An allowed verdict on a model without the reasoning mark. */
const UNMARKED: ModelVerdict = {
  kind: 'allowed',
  price: PRICE,
  reasoning: false,
  vision: false,
};

const refused = (
  reason: Exclude<ModelVerdict, { kind: 'allowed' }>['reason'],
) => ({ kind: 'refused', reason }) satisfies ModelVerdict;

// AC-02.4, AC-02.5, NFR-01: a refusal keeps its reason, and a level above `off` needs the model's reasoning mark.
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
      'a disabled employee',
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
      'a level above off without the mark',
      UNMARKED,
      'ready',
      'medium',
      'reasoning_not_supported',
    ],
    ['off without the mark', UNMARKED, 'ready', 'off', null],
    ['a level on a marked model', MARKED, 'ready', 'high', null],
  ])('%s', (_, verdict, readiness, reasoning, expected) => {
    expect(modelChoiceRefusal({ verdict, readiness, reasoning })).toBe(
      expected,
    );
  });
});
