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
        : lines.join('\n').replaceAll(/^\n+|\n+$/g, ''),
    }))
    .filter((piece) => piece.quote || piece.text !== '');
}

export function UserText({ text }: { text: string }) {
  return (
    <>
      {quotePieces(text).map((piece, index) =>
        piece.quote ? (
          <blockquote
            key={index}
            className="text-muted-foreground border-border my-4 border-s-2 ps-4 whitespace-pre-line first:mt-0 last:mb-0"
          >
            {piece.text}
          </blockquote>
        ) : (
          <p key={index} className="m-0 whitespace-pre-line">
            {piece.text}
          </p>
        ),
      )}
    </>
  );
}
