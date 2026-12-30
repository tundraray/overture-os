import { describe, expect, it } from 'vitest';

import { snippetOf } from './search-snippet';

/** `[` and `]` stand for the marks of `ts_headline`. */
const headline = (text: string): string =>
  text.replaceAll('[', '\u0001').replaceAll(']', '\u0002');

const marked = ({ text, marks }: ReturnType<typeof snippetOf>): string[] =>
  marks.map(({ start, end }) => text.slice(start, end));

// Conversation-search KD-6 and search-result.md: the API returns a bounded fragment around the found word, its
// marks on the found words, «…» exactly where the text goes on. Catches a huge token (base64, padding) returned whole,
// a mark shifted off its word by the cut or the «…», and a «…» missing where the cut dropped text.
describe('snippetOf', () => {
  const padding = 'x'.repeat(59_000);
  it.each([
    {
      name: 'a short fragment stays whole, «…» only from the flags',
      row: {
        headline: headline('Revenue\nreports by [quarter]'),
        before: true,
        after: false,
      },
      text: '…Revenue reports by quarter',
      words: ['quarter'],
    },
    {
      name: 'a huge token after the word is cut, «…» at the end',
      row: {
        headline: headline(
          `"service":"[provider]-[adapter]","message":"${padding}"`,
        ),
        before: false,
        after: false,
      },
      text: `"service":"provider-adapter","message":"${'x'.repeat(160 - 40)}…`,
      words: ['provider', 'adapter'],
    },
    {
      name: 'a huge token before the word is cut, the window ends with the text',
      row: {
        headline: headline(`${padding} timeout [payment]-service`),
        before: false,
        after: false,
      },
      text: '…timeout payment-service',
      words: ['payment'],
    },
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
    {
      name: 'a fragment ending in white space has no space before «…»',
      row: { headline: headline('a [readable] '), before: false, after: true },
      text: 'a readable…',
      words: ['readable'],
    },
    {
      // The defect seen in the sidebar: "…I will pass it to you…" where only the closing punctuation was cut.
      name: 'a cut dropping only punctuation gets no «…» at either edge',
      row: {
        headline: headline(
          `${'.'.repeat(25)} [words] ${'tails '.repeat(25)}— !!!`,
        ),
        before: false,
        after: false,
      },
      text: `words ${'tails '.repeat(25)}—`,
      words: ['words'],
    },
    {
      name: 'a found word longer than the limit keeps its visible part marked',
      row: {
        headline: headline(`a [${'y'.repeat(300)}] b`),
        before: false,
        after: true,
      },
      text: `a ${'y'.repeat(158)}…`,
      words: ['y'.repeat(158)],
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
