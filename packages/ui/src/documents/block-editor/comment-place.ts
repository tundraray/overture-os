import {
  COMMENT_CONTEXT_LENGTH,
  type AddCommentBody,
} from '@overture-os/contracts';

/** Where a comment stands: the quote, the visible text around it and where the quote started when it was written. */
export type CommentPlace = Pick<
  AddCommentBody,
  'quote' | 'before' | 'after' | 'position'
>;

/** A part of the visible text. */
export type TextSpan = { start: number; end: number };

/** The place of a part of the visible text, without the spaces at its ends; null when nothing else is there. */
export function placeAt(
  text: string,
  { start, end }: TextSpan,
): CommentPlace | null {
  const part = text.slice(start, end);
  const quote = part.trim();
  if (quote === '') return null;

  const position = start + part.indexOf(quote);
  const quoteEnd = position + quote.length;
  return {
    quote,
    before: text.slice(
      Math.max(0, position - COMMENT_CONTEXT_LENGTH),
      position,
    ),
    after: text.slice(quoteEnd, quoteEnd + COMMENT_CONTEXT_LENGTH),
    position,
  };
}

/**
 * Finds the phrase of a comment in the visible text of today: of the places with the same words and the same text on at
 * least one side, the one nearest to where the phrase was. An empty side is the edge of the document and is the same
 * only there. Null when the phrase is gone or stands among other words.
 */
export function findPlace(
  text: string,
  { quote, before, after, position }: CommentPlace,
): TextSpan | null {
  let nearest: TextSpan | null = null;

  for (
    let start = text.indexOf(quote);
    start !== -1;
    start = text.indexOf(quote, start + 1)
  ) {
    const end = start + quote.length;

    const sameBefore =
      before === '' ? start === 0 : text.slice(0, start).endsWith(before);

    const sameAfter =
      after === '' ? end === text.length : text.startsWith(after, end);

    if (!sameBefore && !sameAfter) continue;
    if (
      nearest === null ||
      Math.abs(start - position) < Math.abs(nearest.start - position)
    ) {
      nearest = { start, end };
    }
  }

  return nearest;
}
