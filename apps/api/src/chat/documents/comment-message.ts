import type { Language } from '@overture-os/contracts';

import { TEXTS } from '../../i18n/texts';

/** Every character sequence that a reader or a model may take for a new line. */
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/g;

const quoted = (text: string): string =>
  text
    .split(LINE_BREAK)
    .map((line) => `> ${line}`)
    .join('\n');

/**
 * The owner's message that hands a comment to the agent. Each line of the quote and of the
 * comment is marked, so another person's words do not read as the owner's own.
 */
export function commentMessage(
  language: Language,
  comment: {
    readonly title: string;
    readonly quote: string;
    /** `null` — the owner wrote the comment himself. */
    readonly author: string | null;
    readonly text: string;
  },
): string {
  return TEXTS[language].commentToAgent({
    title: comment.title,
    quote: quoted(comment.quote),
    author: comment.author?.replaceAll(LINE_BREAK, ' ') ?? null,
    text: quoted(comment.text),
  });
}
