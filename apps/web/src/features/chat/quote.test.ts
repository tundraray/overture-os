import { describe, expect, it } from 'vitest';
import { appendQuote } from './quote';

// composer-context AC-05.1, AC-05.3, UXRD SQ-02: a quote keeps every line of the fragment behind «> », whole, and never
// glues itself to the text already in the field.
describe('appendQuote', () => {
  it.each([
    [
      'one line into an empty field',
      '',
      'upstream stopped',
      '> upstream stopped\n\n',
    ],
    ['several lines', '', 'first\nsecond', '> first\n> second\n\n'],
    [
      'an empty line inside the fragment',
      '',
      'first\n\nsecond',
      '> first\n> \n> second\n\n',
    ],
    ['Windows line ends', '', 'first\r\nsecond', '> first\n> second\n\n'],
    ['text already in the field', 'Why?', 'a', 'Why?\n\n> a\n\n'],
    [
      'a second quote after the first',
      'Why?\n\n> a\n\n',
      'b',
      'Why?\n\n> a\n\n> b\n\n',
    ],
    [
      'a long fragment, not cut',
      '',
      'x'.repeat(500),
      `> ${'x'.repeat(500)}\n\n`,
    ],
  ])('%s', (_, text, fragment, expected) => {
    expect(appendQuote(text, fragment)).toBe(expected);
  });
});
