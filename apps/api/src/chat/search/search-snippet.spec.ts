import { describe, expect, it } from 'vitest';

import { snippetOf } from './search-snippet';

/** `[` and `]` stand for the marks of `ts_headline`. */
const headline = (text: string): string =>
  text.replaceAll('[', '\u0001').replaceAll(']', '\u0002');

const marked = ({ text, marks }: ReturnType<typeof snippetOf>): string[] =>
  marks.map(({ start, end }) => text.slice(start, end));

describe('snippetOf', () => {
  it.each([
    {
      // The defect seen in the sidebar: a short text came back whole and the two-line clamp hid the word.
      name: 'a short text returned whole starts a few words before a far word',
      row: {
        headline: headline(
          'Answer in one short sentence: why the payment service needs a timeout of 30 [seconds] and what happens without it',
        ),
        before: false,
        after: false,
      },
      text: '…a timeout of 30 seconds and what happens without it',
      words: ['seconds'],
    },
    {
      name: 'a long text is cut at word boundaries on both sides, no space before «…»',
      row: {
        headline: headline(
          `${'words '.repeat(30)}[second] or so ${'tails '.repeat(40)}`,
        ),
        before: false,
        after: false,
      },
      text: `…words words words second or so ${Array(21).fill('tails').join(' ')}…`,
      words: ['second'],
    },
  ])('$name', ({ row, text, words }) => {
    const snippet = snippetOf({
      headline: row.headline,
      continuesBefore: row.before,
      continuesAfter: row.after,
    });

    expect(snippet.text).toBe(text);
    expect(marked(snippet)).toEqual(words);
  });
});
