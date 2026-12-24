import type { QuoteInfo } from '@assistant-ui/react';

/** A text as a quote: every line of it behind «> ». A field reads a lone carriage return as a line end too. */
export const quoteLines = (text: string): string =>
  text
    .split(/\r\n?|\n/)
    .map((line) => `> ${line}`)
    .join('\n');

/**
 * The text a message goes with when the field holds a quote (composer-context UXRD SQ-02, design-web.md KD-3): every
 * line of the quote behind «> », an empty line, then the typed text. Without a quote the text goes as typed; a quote
 * without text is no message — null.
 */
export function quotedText(
  quote: string | undefined,
  text: string,
): string | null {
  if (quote === undefined) return text;
  if (text.trim() === '') return null;
  return `${quoteLines(quote)}\n\n${text}`;
}

/** The library's quote as a sent message's metadata carries it (`metadata.custom.quote`). */
export const isQuoteInfo = (value: unknown): value is QuoteInfo =>
  typeof value === 'object' &&
  value !== null &&
  'text' in value &&
  typeof value.text === 'string' &&
  'messageId' in value &&
  typeof value.messageId === 'string';

/** A run of lines of a user's text: a quote without its «> » marks, or plain text. */
export type QuotePiece = { quote: boolean; text: string };

const QUOTE_MARK = '> ';

/**
 * A user's text split into runs of quoted and plain lines (composer-context KD-4, UXRD SQ-04). A line is quoted
 * only when it starts with «> ». Next to a quote, a text run loses its leading and trailing empty lines — the quote
 * block's own spacing stands there; every other line break stays.
 */
export function quotePieces(text: string): QuotePiece[] {
  const runs: { quote: boolean; lines: string[] }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const quote = line.startsWith(QUOTE_MARK);
    const body = quote ? line.slice(QUOTE_MARK.length) : line;
    const last = runs.at(-1);
    if (last?.quote === quote) last.lines.push(body);
    else runs.push({ quote, lines: [body] });
  }
  if (runs.length === 1)
    return runs.map(({ quote, lines }) => ({ quote, text: lines.join('\n') }));
  return runs
    .map(({ quote, lines }) => ({
      quote,
      text: quote
        ? lines.join('\n')
        : lines.join('\n').replace(/^\n+|\n+$/g, ''),
    }))
    .filter((piece) => piece.quote || piece.text !== '');
}
