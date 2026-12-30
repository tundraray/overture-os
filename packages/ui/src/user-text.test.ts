import { describe, expect, it } from 'vitest';

import { quotePieces } from './user-text';

// composer-context AC-05.2, KD-4, UXRD SQ-04: the bubble shows runs of «> » lines as a quote and every other line as
// text with its line breaks.
describe('quotePieces', () => {
  it.each([
    [
      'a quote on top and a question',
      '> first\n> second\n\nWhy?',
      [
        { quote: true, text: 'first\nsecond' },
        { quote: false, text: 'Why?' },
      ],
    ],
    [
      'two quotes split by an empty line',
      '> a\n\n> b\n\n',
      [
        { quote: true, text: 'a' },
        { quote: true, text: 'b' },
      ],
    ],
    [
      'a quote in the middle',
      'Look:\nhere\n> a\nand\nthere',
      [
        { quote: false, text: 'Look:\nhere' },
        { quote: true, text: 'a' },
        { quote: false, text: 'and\nthere' },
      ],
    ],
    [
      '«>» without a space and «> » inside a line',
      '>a\nb > c',
      [{ quote: false, text: '>a\nb > c' }],
    ],
    [
      'text without a quote keeps its line breaks',
      'one\n\ntwo\n',
      [{ quote: false, text: 'one\n\ntwo\n' }],
    ],
    [
      'an empty quoted line stays in the quote',
      '> a\n> \n> b',
      [{ quote: true, text: 'a\n\nb' }],
    ],
  ])('%s', (_, text, expected) => {
    expect(quotePieces(text)).toEqual(expected);
  });
});
