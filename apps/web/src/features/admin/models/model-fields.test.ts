import { describe, expect, it } from 'vitest';

import type { ModelValues } from '@overture-os/ui';

import { createBodyOf, newModelValues } from './model-fields';

const prices = {
  inputUsdPerMTok: '1',
  outputUsdPerMTok: '5',
  cacheWriteUsdPerMTok: '1,25',
  cacheReadUsdPerMTok: '0,1',
};

describe('createBodyOf', () => {
  // Catches a grouped threshold sent as a fraction: 200 tokens would put nearly every request at the long prices.
  it.each(['200,000', '200.000', '200 000', '200000'])(
    'sends the long-request threshold «%s» as 200000',
    (aboveInputTokens) => {
      const values: ModelValues = {
        ...newModelValues('anthropic'),
        modelName: 'claude-haiku-4-5',
        name: 'Claude Haiku 4.5',
        prices,
        longContext: { aboveInputTokens, prices },
      };

      expect(createBodyOf(values)).toMatchObject({
        longContext: { aboveInputTokens: 200000 },
      });
    },
  );
});
