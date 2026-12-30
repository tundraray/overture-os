import type { ReactNode } from 'react';

import type { MarkedText } from '@overture-os/contracts';

/**
 * The text with each found range in `mark` (search-result.md, Accessibility): weight and colour, no fill.
 * Ranges come from the API as data, so the text is never parsed as HTML. «Мои промпты» draws its found words with it
 * (composer-context KD-7).
 */
export function MarkedTextView({ text, marks }: MarkedText): ReactNode {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const { start, end } of marks) {
    const from = Math.max(start, at);
    const to = Math.min(end, text.length);
    if (from >= to) continue;
    if (from > at) parts.push(text.slice(at, from));
    parts.push(
      <mark key={from} className="bg-transparent font-medium text-foreground">
        {text.slice(from, to)}
      </mark>,
    );
    at = to;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}
