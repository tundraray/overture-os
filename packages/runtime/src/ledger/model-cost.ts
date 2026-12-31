import type { ModelPrice } from '@overture-os/contracts';

/**
 * Usage of one call as the provider reported it: `inputTokens` is the whole input, the cached
 * parts included; `outputTokens` includes thinking; `cacheReadTokens` and `cacheWriteTokens` are
 * the cached parts of the input.
 */
export interface CallUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

const TOKENS_PER_PRICE_UNIT = 1_000_000;

/**
 * Cost of one call in USD; the runtime keeps no prices, they come with the call from the model catalogue. The
 * long-context prices apply when the whole input is larger than their threshold; uncached input, cache write,
 * cache read and output are priced at their own rates.
 */
export function callCostUsd(
  { prices, longContext }: ModelPrice,
  usage: CallUsage,
): number {
  const rates =
    longContext !== null && usage.inputTokens > longContext.aboveInputTokens
      ? longContext.prices
      : prices;

  const uncachedInput = Math.max(
    0,
    usage.inputTokens - usage.cacheReadTokens - usage.cacheWriteTokens,
  );

  const microUsd =
    uncachedInput * rates.inputUsdPerMTok +
    usage.cacheWriteTokens * rates.cacheWriteUsdPerMTok +
    usage.cacheReadTokens * rates.cacheReadUsdPerMTok +
    usage.outputTokens * rates.outputUsdPerMTok;

  return microUsd / TOKENS_PER_PRICE_UNIT;
}
