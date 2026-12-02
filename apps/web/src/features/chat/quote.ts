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
