/**
 * The field's text with a fragment quoted at its end (composer-context UXRD SQ-02, design-web.md KD-3): every line of
 * the fragment behind «> », an empty line between the earlier text and the quote, and an empty line under the quote for
 * what is typed next. The fragment is taken whole.
 */
export function appendQuote(text: string, fragment: string): string {
  const quote = fragment
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');
  // The earlier text keeps its own words; only the line ends before the quote are replaced by one empty line.
  const before = text.replace(/\n+$/, '');
  return before === '' ? `${quote}\n\n` : `${before}\n\n${quote}\n\n`;
}

/** A run of lines of an employee's text: a quote without its «> » marks, or plain text. */
export type QuotePiece = { quote: boolean; text: string };

const QUOTE_MARK = '> ';

/**
 * An employee's text split into runs of quoted and plain lines (composer-context KD-4, UXRD SQ-04). A line is quoted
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
