import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { catalogOf } from '@/i18n/catalog';
import type { CheckLine } from './round-summary';
import { checkText } from './round-text';

const t = createTranslator({
  locale: 'en',
  messages: catalogOf('en'),
  namespace: 'library.attempt',
});
const options = {
  quality: (value: number | null) => String(value),
  usd: (value: number) => `$${value}`,
  baseVersion: 5,
};

// A reason the judge wrote as a sentence ends the check line with one period, not two.
describe('checkText joins a sentence reason with a single period', () => {
  it.each<[CheckLine, string]>([
    [
      { kind: 'critical_error', task: 2, error: 'Wrong total = 391.' },
      'Failed the check: critical error in task 2 — Wrong total = 391.',
    ],
    [
      { kind: 'not_judged', cause: 'failed', reason: 'Provider error.' },
      'Not judged: Provider error.',
    ],
  ])('%o', (line, expected) => {
    expect(checkText(t, line, options)).toBe(expected);
  });
});
