import type { ModelVerdict, ProviderReadiness } from '@overture-os/agents';
import type {
  ModelRefusedReason,
  ReasoningLevel,
} from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { modelChoiceRefusal } from './model-choice';

const ALLOWED: ModelVerdict = {
  kind: 'allowed',
  price: {
    inputUsdPerMTok: 1,
    outputUsdPerMTok: 5,
    cacheWriteUsdPerMTok: 1.25,
    cacheReadUsdPerMTok: 0.1,
  },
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
      boolean,
      ReasoningLevel,
      ModelRefusedReason | null,
    ]
  >([
    [
      'a model outside the grants',
      refused('model_not_allowed'),
      'ready',
      true,
      'off',
      'model_not_allowed',
    ],
    [
      'no model allowed at all',
      refused('no_models_allowed'),
      'ready',
      true,
      'off',
      'no_models_allowed',
    ],
    [
      'a model outside the catalogue',
      refused('model_not_connected'),
      'missing',
      false,
      'off',
      'model_not_connected',
    ],
    [
      'a spent quota',
      refused('quota_exhausted'),
      'ready',
      true,
      'high',
      'quota_exhausted',
    ],
    [
      'a disabled employee',
      refused('owner_disabled'),
      'ready',
      true,
      'off',
      'owner_disabled',
    ],
    [
      'a disabled provider',
      ALLOWED,
      'disabled',
      true,
      'off',
      'provider_disabled',
    ],
    [
      'a provider without its key',
      ALLOWED,
      'key_missing',
      true,
      'off',
      'provider_key_missing',
    ],
    ['a missing provider', ALLOWED, 'missing', true, 'off', 'provider_missing'],
    [
      'a level above off without the mark',
      ALLOWED,
      'ready',
      false,
      'medium',
      'reasoning_not_supported',
    ],
    ['off without the mark', ALLOWED, 'ready', false, 'off', null],
    ['a level on a marked model', ALLOWED, 'ready', true, 'high', null],
  ])('%s', (_, verdict, readiness, reasoningMark, reasoning, expected) => {
    expect(
      modelChoiceRefusal({ verdict, readiness, reasoningMark, reasoning }),
    ).toBe(expected);
  });
});
