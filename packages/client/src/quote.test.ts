import { describe, expect, it } from 'vitest';

import { quotedText } from './quote';

describe('quotedText', () => {
  it.each([
    [
      'a quote of several lines and a question',
      'first\n\nsecond',
      'Why?',
      '> first\n> \n> second\n\nWhy?',
    ],
    [
      'Windows line ends and a lone carriage return',
      'first\r\nsecond\rthird',
      'Why?',
      '> first\n> second\n> third\n\nWhy?',
    ],
    ['text without a quote stays as typed', undefined, 'Why?\n', 'Why?\n'],
    ['a quote without text is not sent', 'first', '  \n', null],
  ])('%s', (_, quote, text, expected) => {
    expect(quotedText(quote, text)).toBe(expected);
  });
});
