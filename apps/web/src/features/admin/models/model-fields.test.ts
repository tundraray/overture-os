import { describe, expect, it } from 'vitest';

import { FIXTURE_TYPED_PRICES } from '@overture-os/contracts/testing';
import type { ModelValues } from '@overture-os/ui';

import { createBodyOf, newModelValues } from './model-fields';

describe('createBodyOf', () => {
  // Catches a grouped threshold sent as a fraction: 200 tokens would put nearly every request at the long prices.
  it.each(['200,000', '200.000', '200 000', '200000'])(
    'sends the long-request threshold «%s» as 200000',
    (aboveInputTokens) => {
      const values: ModelValues = {
        ...newModelValues('anthropic'),
        modelName: 'claude-haiku-4-5',
        name: 'Claude Haiku 4.5',
        prices: FIXTURE_TYPED_PRICES,
        longContext: { aboveInputTokens, prices: FIXTURE_TYPED_PRICES },
      };

      expect(createBodyOf(values)).toMatchObject({
        longContext: { aboveInputTokens: 200000 },
      });
    },
  );
});
