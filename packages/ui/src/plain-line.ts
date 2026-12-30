/** Markdown signs a one-line text drops (conversation-outline.md, Content Rules): fences, line marks, links, emphasis and code. */
const MARKUP: readonly (readonly [RegExp, string])[] = [
  [/```[^\n]*/g, ''],
  [/^[ \t]*(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+/gm, ''],
  [/!?\[([^\]]*)\]\([^)]*\)/g, '$1'],
  [/[*`~]+/g, ''],
  [/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, ''],
];

/** Markdown text as one line of plain text: an outline row, a palette search snippet. */
export function plainLine(text: string): string {
  return MARKUP.reduce(
    (line, [pattern, replacement]) => line.replace(pattern, replacement),
    text,
  )
    .replaceAll(/\s+/g, ' ')
    .trim();
}
