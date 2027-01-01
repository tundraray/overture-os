import type { MarkdownNode } from '@milkdown/kit/transformer';
import { $nodeSchema, $remark } from '@milkdown/kit/utils';

import { DRAWN_LANGUAGES } from '../../lib';

import {
  formulaRanges,
  rangeOf,
  type SourceNode,
  type TextRange,
} from './formula-ranges';

const FIRST_MARK = 0xe9_00;
const LAST_MARK = 0xf8_ff;

/** Whether the text holds the character, as it is or as its number: `&#xE900;` or `&#59648;`. */
const holds = (text: string, code: number): boolean =>
  text.includes(String.fromCharCode(code)) ||
  new RegExp(`&#(?:x0*${code.toString(16)}|0*${code});`, 'i').test(text);

/** A character of the private use area that the text does not hold, so whatever starts with it is a stand-in. */
function freeMark(text: string): string {
  for (let code = FIRST_MARK; code <= LAST_MARK; code++) {
    if (!holds(text, code)) return String.fromCharCode(code);
  }

  throw new Error('the text holds every mark of a stand-in');
}

/**
 * A stand-in for the n-th formula, as long as the formula: the mark, the number in two digits and a filler, all from the
 * private use area. The parser reads the text around it as it would without the formula and every place stays the same.
 */
const standIn = (mark: string, index: number, length: number): string =>
  mark +
  String.fromCharCode(0xe1_00 + (index >> 10), 0xe5_00 + (index & 1023)) +
  '\uE001'.repeat(length - 3);

/** The start of each stand-in; its length is its formula's. */
const standIns = (mark: string): RegExp =>
  new RegExp(`${mark}([\uE100-\uE4FF])([\uE500-\uE8FF])`, 'g');

const numberOf = (match: readonly string[]): number =>
  ((match[1].charCodeAt(0) - 0xe1_00) << 10) + match[2].charCodeAt(0) - 0xe5_00;

/** The source of a range without the quote marks and the indent its later lines repeat from the block around it. */
function sourceOf(text: string, range: TextRange, blockFrom: number): string {
  const start = text.slice(
    text.lastIndexOf('\n', blockFrom - 1) + 1,
    blockFrom,
  );

  const quotes = start.split('>').length - 1;
  const [first = '', ...rest] = text.slice(range.from, range.to).split('\n');
  // A `>` past the quotes the block stands in is its own.
  const prefix = new RegExp(`^[ \\t]*(?:>[ \\t]*){0,${quotes}}`);

  const inner = rest.map((line) => {
    const repeated = prefix.exec(line.slice(0, start.length))?.[0] ?? '';
    return line.slice(repeated.length);
  });

  return [first, ...inner].join('\n');
}

/** The tree with each formula, drawn code block and HTML block as one node that carries its source. */
function withVerbatimNodes(
  tree: SourceNode,
  text: string,
  formulas: readonly TextRange[],
  mark: string,
): SourceNode {
  const pattern = standIns(mark);

  /** A value cut at its formulas: the text between them and the place of each in the source. */
  const cut = (value: string): (string | TextRange)[] => {
    const parts: (string | TextRange)[] = [];
    let at = 0;

    for (const match of value.matchAll(pattern)) {
      const range = formulas[numberOf(match)];
      parts.push(value.slice(at, match.index), range);
      at = match.index + range.to - range.from;
    }

    return [...parts, value.slice(at)].filter((part) => part !== '');
  };

  const restore = (value: string): string =>
    cut(value)
      .map((part) =>
        typeof part === 'string' ? part : text.slice(part.from, part.to),
      )
      .join('');

  const pieces = (value: string, blockFrom: number): SourceNode[] =>
    cut(value).map((part) =>
      typeof part === 'string'
        ? { type: 'text', value: part }
        : { type: 'formula', raw: sourceOf(text, part, blockFrom) },
    );

  const inline = (node: SourceNode, blockFrom: number): SourceNode[] => {
    if (node.type === 'text' && node.value !== undefined) {
      const parts = pieces(node.value, blockFrom);
      // A text without formulas keeps its place in the source.
      return parts.length > 1 || parts[0]?.type === 'formula' ? parts : [node];
    }

    return [
      {
        ...node,
        ...(node.value !== undefined && { value: restore(node.value) }),
        ...(node.url !== undefined && { url: restore(node.url) }),
        ...(node.children !== undefined && {
          children: node.children.flatMap((child) => inline(child, blockFrom)),
        }),
      },
    ];
  };

  const block = (node: SourceNode, parent: SourceNode): SourceNode => {
    const range = rangeOf(node);
    if (range === null) return node;
    if (
      node.type === 'html' ||
      (node.type === 'code' && DRAWN_LANGUAGES.has(node.lang ?? ''))
    ) {
      return {
        type: 'verbatim',
        raw: sourceOf(text, range, range.from),
        position: node.position,
      };
    }
    if (
      node.type === 'paragraph' ||
      node.type === 'heading' ||
      node.type === 'tableCell'
    ) {
      const children = (node.children ?? []).flatMap((child) =>
        inline(child, range.from),
      );

      const only = children.length === 1 ? children[0] : undefined;
      // The checkbox of a task is written before a text, so the formula of a task stays in its line.
      return node.type === 'paragraph' &&
        only?.type === 'formula' &&
        typeof parent.checked !== 'boolean'
        ? { type: 'verbatim', raw: only.raw, position: node.position }
        : { ...node, children };
    }

    return node.children === undefined
      ? node
      : { ...node, children: node.children.map((child) => block(child, node)) };
  };

  return {
    ...tree,
    children: tree.children?.map((child) => block(child, tree)),
  };
}

/**
 * Reads a document so that what the editor does not edit inside — drawn code blocks, formulas and HTML blocks, at any
 * depth — is one node with its exact source. It reads the text twice: the first tree says where formulas can be, the
 * second is read with a stand-in for each formula, so a character of a formula never becomes markup.
 */
export const verbatimSource = $remark(
  'verbatimSource',
  () =>
    function () {
      const read = this.parser;
      if (read === undefined) {
        throw new Error('verbatimSource needs the Markdown parser before it');
      }

      this.parser = (text, file) => {
        const tree: SourceNode = read(text, file);
        const formulas = formulaRanges(text, tree);
        const mark = freeMark(text);
        if (formulas.length === 0) {
          return withVerbatimNodes(tree, text, [], mark);
        }

        let masked = '';
        let from = 0;

        for (const [index, range] of formulas.entries()) {
          masked +=
            text.slice(from, range.from) +
            standIn(mark, index, range.to - range.from);

          from = range.to;
        }

        masked += text.slice(from);
        return withVerbatimNodes(read(masked, file), text, formulas, mark);
      };
    },
);

/**
 * The Markdown node of a drawn code block or a formula in a line for the serializer: its value is written as it is. The
 * serializer joins a line that starts with an `html` node to the line above.
 */
export const EXACT_SOURCE = 'exactSource';

const rawOf = (node: MarkdownNode): string =>
  typeof node.raw === 'string' ? node.raw : '';

/** A drawn code block, a formula on its own line or an HTML block: one block with its source. */
export const verbatimSchema = $nodeSchema('verbatim', () => ({
  group: 'block',
  atom: true,
  isolating: true,
  marks: '',
  attrs: { raw: { validate: 'string' } },
  parseDOM: [
    {
      tag: 'div[data-verbatim]',
      getAttrs: (dom) => ({ raw: dom.dataset.verbatim }),
    },
  ],
  toDOM: (node) => ['div', { 'data-verbatim': node.attrs.raw }],
  parseMarkdown: {
    match: (node) => node.type === 'verbatim',
    runner: (state, node, type) => {
      state.addNode(type, { raw: rawOf(node) });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'verbatim',
    // The serializer writes both as they are. A fence can follow the text of a tight item at once; what is not a fence
    // needs an empty line there, which an `html` node gets.
    runner: (state, node) => {
      const { raw } = node.attrs;

      state.addNode(
        /^(?:`{3}|~{3})/.test(raw) ? EXACT_SOURCE : 'html',
        undefined,
        raw,
      );
    },
  },
}));

/** A formula inside a line of text: one character with its source. */
export const formulaSchema = $nodeSchema('formula', () => ({
  group: 'inline',
  inline: true,
  atom: true,
  attrs: { raw: { validate: 'string' } },
  parseDOM: [
    {
      tag: 'span[data-formula]',
      getAttrs: (dom) => ({ raw: dom.dataset.formula }),
    },
  ],
  toDOM: (node) => ['span', { 'data-formula': node.attrs.raw }],
  leafText: (node) => String(node.attrs.raw),
  parseMarkdown: {
    match: (node) => node.type === 'formula',
    runner: (state, node, type) => {
      state.addNode(type, { raw: rawOf(node) });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'formula',
    runner: (state, node) => {
      state.addNode(EXACT_SOURCE, undefined, node.attrs.raw);
    },
  },
}));
