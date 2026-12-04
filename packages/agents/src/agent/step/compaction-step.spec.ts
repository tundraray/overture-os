import { compactionDue, compactionThreshold } from './compaction-step';

// context-window design-core.md KD-3, AC-02.1, AC-02.2: the threshold is 90% of the model's window, rounded up to a
// whole token, and 200 000 tokens for a model with no window.
describe('the next step compacts once the input tokens of the last call reach 90% of the model window', () => {
  it.each<[string, number | null, number | null, boolean]>([
    ['window 1000, 899 tokens', 1000, 899, false],
    ['window 1000, 900 tokens', 1000, 900, true],
    ['window 1001, 900 tokens', 1001, 900, false],
    ['window 1001, 901 tokens', 1001, 901, true],
    ['window 70, 63 tokens (no floating-point excess)', 70, 63, true],
    ['no window, 199 999 tokens', null, 199_999, false],
    ['no window, 200 000 tokens', null, 200_000, true],
    ['no last call', 1000, null, false],
  ])('%s -> compacts: %s', (_, window, lastInputTokens, due) => {
    expect(
      compactionDue({ lastInputTokens }, compactionThreshold(window)),
    ).toBe(due);
  });
});
