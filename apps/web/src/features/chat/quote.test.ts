import { describe, expect, it } from 'vitest';
import { quotedText } from '@overture-os/client';
import { quotePieces } from '@overture-os/ui';

// chat-library AC-11.4, composer-context UXRD SQ-02: the quote goes first, every line behind «> », whole; a quote alone
// is no message.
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
