import { escapeCurrencyDollars } from '@assistant-ui/react-markdown';

type SourcePoint = { line: number; column: number; offset?: number };

/** A node of the parsed Markdown, as far as this folder reads it. */
export type SourceNode = {
  type: string;
  value?: string;
  children?: SourceNode[];
  position?: { start: SourcePoint; end: SourcePoint };
  lang?: string | null;
  url?: string;
  /** Of a list item: whether the task is done; null in an item that is not a task. */
  checked?: boolean | null;
  /** The source text a drawn block or a formula carries. */
  raw?: string;
};

export type TextRange = { from: number; to: number };

/** A character that takes the place of one a formula cannot start or end at; the length of the text stays. */
const BLANK = '\u0001';

/** Text of one paragraph: a line break in it, never an empty line. */
const BODY = String.raw`(?:(?!\n[ \t>]*\n)[\s\S])+?`;
const DISPLAY = String.raw`\\{1,2}\[${BODY}\\{1,2}\]`;

/** Formulas inside a paragraph, a heading or a cell, in the notations the reading view draws. */
const INLINE_FORMULA = new RegExp(
  [
    DISPLAY,
    String.raw`\\{1,2}\([^\n]+?\\{1,2}\)`,
    String.raw`\[\/(math|inline)\]${BODY}\[\/\1\]`,
    String.raw`\$\$(?:(?!\n[ \t>]*\n)[^$])+?\$\$`,
    String.raw`\$(?:(?!\n[ \t>]*\n)[^$])+?\$`,
  ]
    .map((notation) => String.raw`(?<!\\)${notation}`)
    .join('|'),
  'g',
);

/**
 * Display formulas whose marks open and close a line. Their lines can look like list items or headings, so they are
 * found in the whole text and not in its blocks.
 */
const BLOCK_FORMULA = new RegExp(
  String.raw`(?<=^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)` +
    String.raw`(?:\$\$[ \t]*\n[\s\S]*?\n[ \t>]*\$\$|${DISPLAY})(?=[ \t]*$)`,
  'gm',
);

const PHRASING = new Set(['paragraph', 'heading', 'tableCell']);

export const rangeOf = (node: SourceNode): TextRange | null => {
  const from = node.position?.start.offset;
  const to = node.position?.end.offset;
  return from === undefined || to === undefined ? null : { from, to };
};

/** Where a formula cannot be: code, HTML blocks and the addresses of links and images. */
function closedRanges(node: SourceNode, inText: boolean): TextRange[] {
  const range = rangeOf(node);

  const closed =
    node.type === 'code' ||
    node.type === 'inlineCode' ||
    node.type === 'image' ||
    node.type === 'definition' ||
    (node.type === 'html' && !inText);

  if (closed) return range === null ? [] : [range];

  const inner = (node.children ?? []).flatMap((child) =>
    closedRanges(child, inText || PHRASING.has(node.type)),
  );

  const lastText = node.children?.at(-1);
  if (node.type !== 'link' || range === null || lastText === undefined) {
    return inner;
  }

  const text = rangeOf(lastText);
  return text === null ? inner : [...inner, { from: text.to, to: range.to }];
}

const phrasingRanges = (node: SourceNode): TextRange[] => {
  if (!PHRASING.has(node.type)) {
    return (node.children ?? []).flatMap(phrasingRanges);
  }

  const range = rangeOf(node);
  return range === null ? [] : [range];
};

/** The dollars the reading view takes for money, by their place in the text. */
function moneyPlaces(text: string): number[] {
  const escaped = escapeCurrencyDollars(text);
  const places: number[] = [];

  for (let at = 0, inEscaped = 0; at < text.length; at++, inEscaped++) {
    if (text[at] === '$' && escaped[inEscaped] === '\\') {
      places.push(at);
      inEscaped++;
    }
  }

  return places;
}

function blank(text: string, ranges: readonly TextRange[]): string {
  const characters = text.split('');

  for (const { from, to } of ranges) {
    for (let at = from; at < to; at++) {
      if (characters[at] !== '\n') characters[at] = BLANK;
    }
  }

  return characters.join('');
}

/** The formulas of a text, in order: what the reading view draws as formulas and nothing else. */
export function formulaRanges(text: string, tree: SourceNode): TextRange[] {
  if (!/[$\\]|\[\//.test(text)) return [];

  const money = text.includes('$') ? moneyPlaces(text) : [];

  const open = blank(text, [
    ...closedRanges(tree, false),
    ...money.map((at) => ({ from: at, to: at + 1 })),
  ]);

  const find = (within: string, notation: RegExp, offset: number) =>
    [...within.matchAll(notation)].map((match) => ({
      from: offset + match.index,
      to: offset + match.index + match[0].length,
    }));

  const blocks = find(open, BLOCK_FORMULA, 0);
  const rest = blank(open, blocks);

  const inline = phrasingRanges(tree).flatMap(({ from, to }) =>
    find(rest.slice(from, to), INLINE_FORMULA, from),
  );

  return [...blocks, ...inline].sort((a, b) => a.from - b.from);
}
