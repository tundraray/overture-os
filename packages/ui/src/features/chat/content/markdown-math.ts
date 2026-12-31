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

export const MATH_REMARK_PLUGINS = [remarkMath, remarkLoneFormulaAsDisplay];
export const MATH_REHYPE_PLUGINS: NonNullable<
  MarkdownTextPrimitiveProps['rehypePlugins']
> = [[rehypeKatex, KATEX_OPTIONS]];
