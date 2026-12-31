import { describe, expect, it } from 'vitest';

import { findPlace, placeAt } from './comment-place';

const TEXT = 'The queue grew.\nThe team slept.\nThe queue grew.\nThe end.';

/** The place of the `nth` phrase of a text, as a comment keeps it. */
function placeOf(text: string, phrase: string, nth = 0) {
  let start = text.indexOf(phrase);

  for (let seen = 0; seen < nth; seen += 1) {
    start = text.indexOf(phrase, start + 1);
  }

  const place = placeAt(text, { start, end: start + phrase.length });
  if (place === null) throw new Error('the phrase is empty');

  return place;
}

describe('findPlace', () => {
  it.each([
    {
      name: 'the second of two equal phrases',
      place: placeOf(TEXT, 'queue grew', 1),
      now: TEXT,
      start: TEXT.lastIndexOf('queue grew'),
    },
    {
      name: 'the phrase after a text put above it',
      place: placeOf(TEXT, 'team slept'),
      now: `A new first line.\n${TEXT}`,
      start: `A new first line.\n${TEXT}`.indexOf('team slept'),
    },
    {
      name: 'the phrase with the text on one side changed',
      place: placeOf(TEXT, 'team slept'),
      now: TEXT.replace('slept.\nThe queue', 'slept.\nOur queue'),
      start: TEXT.indexOf('team slept'),
    },
    {
      name: 'nothing when the phrase is gone and its twin stands elsewhere',
      place: placeOf(
        'One. The bill is paid. Two. Ask Ann: The bill is paid, she said.',
        'The bill is paid',
      ),
      now: 'One. Two. Ask Ann: The bill is paid, she said.',
      start: null,
    },
    {
      name: 'the phrase at the edge of the document',
      place: placeOf(TEXT, 'The queue'),
      now: TEXT.replace('queue grew.', 'queue fell.'),
      start: 0,
    },
    {
      name: 'nothing when the edge is no longer beside the phrase',
      place: placeOf('Hello', 'Hello'),
      now: 'Oh, Hello there',
      start: null,
    },
  ])('finds $name', ({ place, now, start }) => {
    expect(findPlace(now, place)?.start ?? null).toBe(start);
  });
});

it('keeps the phrase without the spaces around it', () => {
  expect(placeAt('One two three', { start: 3, end: 8 })).toEqual({
    quote: 'two',
    before: 'One ',
    after: ' three',
    position: 4,
  });
});
