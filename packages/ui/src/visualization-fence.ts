import type { SyntaxHighlighterProps } from '@assistant-ui/react-markdown';

import { REPORT_FENCE_LANGUAGE } from '@overture-os/contracts';

export const INLINE_VIS_LANGUAGE = 'inline-vis';
export const MERMAID_LANGUAGE = 'mermaid';

/** The fence languages a text draws instead of showing their code; `math` is a formula. */
export const DRAWN_LANGUAGES: ReadonlySet<string> = new Set([
  INLINE_VIS_LANGUAGE,
  REPORT_FENCE_LANGUAGE,
  MERMAID_LANGUAGE,
  'math',
]);

const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})/;
// The closing line may carry the prefixes of an enclosing blockquote or list item.
const CLOSING_FENCE = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/;

/**
 * Whether the source of a fenced code block — the text under the node's position — ends with its closing fence
 * line (design-inline-vis.md, KD-2). The fence closes with a line of at least as many of the same characters.
 */
export function isClosedFence(source: string): boolean {
  const lines = source.replace(/\s+$/, '').split(/\r?\n/);
  if (lines.length < 2) return false;
  const opening = OPENING_FENCE.exec(lines[0] ?? '')?.[1];
  const closing = CLOSING_FENCE.exec(lines.at(-1) ?? '')?.[1];
  if (opening === undefined || closing === undefined) return false;
  return (
    closing.startsWith(opening.charAt(0)) && closing.length >= opening.length
  );
}

/** The block title from the fence line after the language (KD-1); hast keeps it in `data.meta`. */
export function fenceTitle(
  node: SyntaxHighlighterProps['node'],
): string | null {
  const data: unknown = node?.data;
  if (typeof data !== 'object' || data === null || !('meta' in data))
    return null;
  return typeof data.meta === 'string' && data.meta.trim() !== ''
    ? data.meta.trim()
    : null;
}
