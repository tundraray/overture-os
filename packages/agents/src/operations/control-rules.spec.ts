import { describe, expect, it } from 'vitest';
import { isRetryable } from './control-rules';

// turn-context AC-04.3, AC-04.6: the one rule of the retry route and the view's `retryable`.
describe('isRetryable', () => {
  it.each([
    ['failed by the model', 'failed', 'model_error', true],
    ['failed without a reason', 'failed', null, true],
    ['failed by the quota', 'failed', 'quota_exhausted', false],
    ['failed by a disabled account', 'failed', 'owner_disabled', false],
    ['working again after a retry', 'working', null, false],
    ['queued again after a retry', 'queued', null, false],
  ])('%s → %s', (_, status, failureReason, expected) => {
    expect(isRetryable({ status, failureReason })).toBe(expected);
  });
});
