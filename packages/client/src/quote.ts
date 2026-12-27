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
