import 'katex/dist/katex.min.css';

import type { MarkdownTextPrimitiveProps } from '@assistant-ui/react-markdown';
import rehypeKatex, { type Options as KatexOptions } from 'rehype-katex';
import remarkMath from 'remark-math';

import type { MdNode } from './markdown-text';

/**
 * Formulas (chat-shell design, untrusted markdown): `trust` off, so no command yields a link, an HTML class or an
 * attribute; a formula KaTeX cannot parse stays its own source, which the `katex-error` rule sets as inline code.
 */
const KATEX_OPTIONS: KatexOptions = {
  trust: false,
  strict: 'ignore',
  errorColor: 'var(--foreground)',
};

/**
 * `$` is also a currency sign: a `$…$` with a space inside either edge or a digit right after it (`0.5 $ or 0.3 $`,
 * `$0.5 or $0.3`) is text, not a formula.
 */
const MONEY = /^\$(?!\$)(?:\s[^]*|[^]*\s)\$$/;

const markMoney = (node: MdNode, source: string) => {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (
    node.type === 'inlineMath' &&
    start !== undefined &&
    end !== undefined &&
    (MONEY.test(source.slice(start, end)) ||
      (source[start + 1] !== '$' && /\d/.test(source[end] ?? '')))
  ) {
    node.type = 'text';
    node.value = source.slice(start, end);
    delete node.data;
    return;
  }

  for (const child of node.children ?? []) markMoney(child, source);
};

const remarkMoneyAsText = () => (tree: MdNode, file: { value: unknown }) => {
  markMoney(tree, String(file.value));
};

/**
 * A paragraph that is one formula and nothing else is display math: remark-math parses a one-line `$$…$$` as inline
 * math, which models write for a formula on its own line.
 */
const markLoneFormula = (node: MdNode) => {
  const only = node.children?.length === 1 ? node.children[0] : undefined;
  if (node.type === 'paragraph' && only?.type === 'inlineMath') {
    only.data = {
      ...only.data,
      hProperties: { className: ['language-math', 'math-display'] },
    };

    return;
  }

  for (const child of node.children ?? []) markLoneFormula(child);
};

const remarkLoneFormulaAsDisplay = () => markLoneFormula;

export const MATH_REMARK_PLUGINS = [
  remarkMath,
  remarkMoneyAsText,
  remarkLoneFormulaAsDisplay,
];
export const MATH_REHYPE_PLUGINS: NonNullable<
  MarkdownTextPrimitiveProps['rehypePlugins']
> = [[rehypeKatex, KATEX_OPTIONS]];
