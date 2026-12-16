'use client';

import '@assistant-ui/react-markdown/styles/dot.css';
import 'katex/dist/katex.min.css';

import {
  type CodeHeaderProps,
  escapeCurrencyDollars,
  MarkdownTextPrimitive,
  type MarkdownTextPrimitiveProps,
  memoizeMarkdownComponents,
  normalizeMathDelimiters,
  type SyntaxHighlighterProps,
  useIsMarkdownCodeBlock,
} from '@assistant-ui/react-markdown';
import rehypeKatex, { type Options as KatexOptions } from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import {
  type ComponentProps,
  type FC,
  createContext,
  memo,
  useContext,
  useMemo,
  useState,
} from 'react';
import type { TextMessagePartProps } from '@assistant-ui/react';
import { CheckIcon, CopyIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import {
  isRenderableImageSrc,
  linkPolicy,
} from '@/features/chat/content/markdown-policy';
import { cn } from '@/lib/utils';
import { ACTION_BUTTON_CLASS } from '@/features/chat/thread/message-action';
import { HighlightedCode } from './code-highlight';
import { SourceMark } from './source-link';

type MarkdownTextProps = Partial<TextMessagePartProps> & {
  components?: Parameters<typeof memoizeMarkdownComponents>[0];
  componentsByLanguage?: MarkdownTextPrimitiveProps['componentsByLanguage'];
  /** Every image through its fallback, never fetched: model-written documents built from tool outputs. */
  imagesAsFallback?: boolean;
};

const shallowEqual = (
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(b).every((key) => a[key] === b[key]));

/** Keeps the previous object identity while its keys and values stay shallowly equal. */
const useShallowStable = <T extends Record<string, unknown> | undefined>(
  value: T,
): T => {
  const [stable, setStable] = useState(value);
  if (!shallowEqual(stable, value)) {
    // Adjusting state during render is React's sanctioned "previous value" pattern.
    setStable(value);
    return value;
  }
  return stable;
};

/**
 * Formulas (chat-shell design, untrusted markdown): `trust` off, so no command yields a link, an HTML class or an
 * attribute; a formula KaTeX cannot parse stays its own source, which the `katex-error` rule sets as inline code.
 */
const KATEX_OPTIONS: KatexOptions = {
  trust: false,
  strict: 'ignore',
  errorColor: 'var(--foreground)',
};

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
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
  node.children?.forEach(markLoneFormula);
};
const remarkLoneFormulaAsDisplay = () => markLoneFormula;

/** `[n]` of digits: a source number (chat-elements KD-1); `[1, 3]` and `[^1]` are not. */
const SOURCE_NUMBER = /\[(\d+)\]/g;

/** Nodes whose text never becomes a source mark: a link's own text. Code and formulas hold no text nodes. */
const KEEPS_NUMBERS = new Set(['link', 'linkReference']);

/** A text node's pieces: its text around each `[n]`, and each `[n]` as a `data` element that carries `n`. */
const sourceNumberPieces = (text: string): MdNode[] => {
  const pieces: MdNode[] = [];
  let from = 0;
  for (const match of text.matchAll(SOURCE_NUMBER)) {
    if (match.index > from)
      pieces.push({ type: 'text', value: text.slice(from, match.index) });
    pieces.push({
      type: 'sourceNumber',
      data: { hName: 'data', hProperties: { value: match[1] } },
      children: [{ type: 'text', value: match[0] }],
    });
    from = match.index + match[0].length;
  }
  if (from < text.length)
    pieces.push({ type: 'text', value: text.slice(from) });
  return pieces;
};

const markSourceNumbers = (node: MdNode) => {
  if (node.children === undefined || KEEPS_NUMBERS.has(node.type)) return;
  node.children = node.children.flatMap((child) => {
    if (child.type === 'text') return sourceNumberPieces(child.value ?? '');
    markSourceNumbers(child);
    return [child];
  });
};
/**
 * `[n]` in text outside code and links becomes its own element; whether it is a mark decides the element by the
 * sources its answer provides, so the parse is the same for every text (chat-elements KD-1).
 */
const remarkSourceNumbers = () => markSourceNumbers;

const REMARK_PLUGINS = [
  remarkGfm,
  remarkMath,
  remarkLoneFormulaAsDisplay,
  remarkSourceNumbers,
];
const REHYPE_PLUGINS: NonNullable<MarkdownTextPrimitiveProps['rehypePlugins']> =
  [[rehypeKatex, KATEX_OPTIONS]];

/**
 * The text the markdown is parsed from: `\(…\)`, `\[…\]` and the like become dollar math, and a price such as
 * "$5 to $10" stays text. A fragment's node offsets count in this text, so whoever slices by them slices it too.
 */
export const preprocessMath = (text: string) =>
  escapeCurrencyDollars(normalizeMathDelimiters(text));

/** The smoothed status of the text the markdown shows, as its container gets it (chat-elements KD-7); null outside one. */
const MarkdownStatusContext = createContext<string | null>(null);

/**
 * The markdown's container: `MarkdownTextPrimitive` hands it the smoothed status as `data-status`, and the blocks inside
 * read it from the context; a change of the status re-renders the container, so they follow it.
 */
function StatusContainer(
  props: ComponentProps<'div'> & { 'data-status': string },
) {
  return (
    <MarkdownStatusContext value={props['data-status']}>
      <div {...props} />
    </MarkdownStatusContext>
  );
}

/** The text around the block is still being written: a fence inside it may not be closed yet. */
export function useMarkdownWriting(): boolean {
  const status = useContext(MarkdownStatusContext);
  if (status === null)
    throw new Error('useMarkdownWriting must be used inside MarkdownText');
  return status === 'running';
}

const MarkdownTextImpl: FC<MarkdownTextProps> = ({
  components,
  componentsByLanguage,
  imagesAsFallback = false,
}) => {
  const stableComponents = useShallowStable(components);
  const stableComponentsByLanguage = useShallowStable(componentsByLanguage);
  const markdownComponents = useMemo(() => {
    const base = imagesAsFallback
      ? { ...defaultComponents, ...fallbackImages }
      : defaultComponents;
    if (!stableComponents) return base;
    return {
      ...base,
      ...memoizeMarkdownComponents(stableComponents),
    };
  }, [stableComponents, imagesAsFallback]);

  return (
    <MarkdownTextPrimitive
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={REHYPE_PLUGINS}
      preprocess={preprocessMath}
      // The answer text (foundations, Typography): Reading here, so a report or a document reads like an answer whatever
      // wraps it. Its blocks stand in normal flow, so the larger of two neighbouring gaps wins.
      className="aui-md text-reading"
      containerComponent={StatusContainer}
      components={markdownComponents}
      componentsByLanguage={stableComponentsByLanguage}
      // The library's smooth reveal (on by default) evens out text still arriving: the first text shows at once, a
      // finished answer opens whole, and reduced motion turns it off.
      defer
    />
  );
};

export const MarkdownText = memo(MarkdownTextImpl);

/**
 * The header of a code block in the reply, a 36 px row: language in Caption and "Copy"; the visualization block reuses
 * it. With the `pre` under it, it draws one recessed box with a 1 px border and radius lg (foundations, code, formulas
 * and diagrams in an answer).
 */
const CodeHeader: FC<CodeHeaderProps> = ({ language, code }) => {
  const t = useTranslations('chat');
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const onCopy = () => {
    if (!code || isCopied) return;
    void copyToClipboard(code);
  };

  return (
    <div className="aui-code-header-root bg-surface-recessed mt-4 flex h-9 items-center justify-between rounded-t-lg border border-b-0 pr-1 pl-4 first:mt-0">
      <span className="aui-code-header-language text-muted-foreground text-caption">
        {language}
      </span>
      <TooltipIconButton
        tooltip={t('copy')}
        onClick={onCopy}
        className={ACTION_BUTTON_CLASS}
      >
        {!isCopied && (
          <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
        )}
        {isCopied && (
          <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
        )}
      </TooltipIconButton>
    </div>
  );
};

/** The body of a code block: the code coloured by Shiki inside the reply's `pre`. */
const CodeBody: FC<SyntaxHighlighterProps> = ({
  node,
  components: { Pre, Code },
  code,
  language,
}) => (
  <Pre>
    <Code node={node}>
      <HighlightedCode code={code} language={language} />
    </Code>
  </Pre>
);

/**
 * The ordinary code block of the reply — header with "Copy", then the code — for a fragment of a language the reply
 * draws itself (`inline-vis`, `report`, `mermaid`) when it cannot draw it, and for that fragment's "Show code".
 */
export function PlainCodeBlock(props: SyntaxHighlighterProps) {
  return (
    <>
      <CodeHeader
        node={props.node}
        language={props.language}
        code={props.code}
      />
      <CodeBody {...props} />
    </>
  );
}

/** A link in answer text: always underlined in the accent colour; hover thickens the underline and keeps the colour, so contrast holds. */
const MARKDOWN_LINK_CLASS =
  'aui-md-a text-primary underline decoration-1 underline-offset-2 hover:decoration-2';

const NewTabHint: FC = () => {
  const t = useTranslations('chat');
  return <span className="sr-only"> {t('newTab')}</span>;
};

type MarkdownImageFallbackProps = {
  src: unknown;
  alt: string | undefined;
};

/** Stands in for an image the browser must not fetch: a new-tab link when the source is a safe link, a placeholder otherwise. */
const MarkdownImageFallback: FC<MarkdownImageFallbackProps> = ({
  src,
  alt,
}) => {
  const t = useTranslations('chat.markdownImage');
  const policy = linkPolicy(typeof src === 'string' ? src : undefined);
  if (policy.kind === 'new-tab') {
    return (
      <a
        href={policy.href}
        target="_blank"
        rel="noopener noreferrer"
        className={MARKDOWN_LINK_CLASS}
      >
        {alt ? t('link', { alt }) : t('linkNoAlt')}
        <NewTabHint />
      </a>
    );
  }
  return (
    <span className="aui-md-img-unavailable text-muted-foreground">
      {alt ? t('unavailable', { alt }) : t('unavailableNoAlt')}
    </span>
  );
};

const fallbackImages = memoizeMarkdownComponents({
  img: ({ src, alt }) => <MarkdownImageFallback src={src} alt={alt} />,
});

/** Headings 4–6: Reading in 600, 16 px above, 4 px below (foundations, answer text). */
const HEADING_MINOR =
  'mt-4 mb-1 scroll-m-20 font-semibold first:mt-0 last:mb-0';

/** A list: items without a gap, the marker in a 26 px indent that a nested list repeats; 16 px around a top list. */
const LIST = 'my-4 ps-[26px] first:mt-0 last:mb-0 [li>&]:my-0';

const defaultComponents = memoizeMarkdownComponents({
  h1: ({ className, ...props }) => (
    <h1
      className={cn(
        'aui-md-h1 mt-6 mb-2 scroll-m-20 text-display first:mt-0 last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  h2: ({ className, ...props }) => (
    <h2
      className={cn(
        'aui-md-h2 mt-4 mb-1 scroll-m-20 text-title first:mt-0 last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  h3: ({ className, ...props }) => (
    <h3
      className={cn(
        'aui-md-h3 mt-4 mb-1 scroll-m-20 text-heading first:mt-0 last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  h4: ({ className, ...props }) => (
    <h4 className={cn(HEADING_MINOR, 'aui-md-h4', className)} {...props} />
  ),
  h5: ({ className, ...props }) => (
    <h5 className={cn(HEADING_MINOR, 'aui-md-h5', className)} {...props} />
  ),
  h6: ({ className, ...props }) => (
    <h6 className={cn(HEADING_MINOR, 'aui-md-h6', className)} {...props} />
  ),
  p: ({ className, ...props }) => (
    <p
      className={cn('aui-md-p my-4 first:mt-0 last:mb-0', className)}
      {...props}
    />
  ),
  a: ({ className, href, children, ...props }) => {
    const policy = linkPolicy(href);
    if (policy.kind === 'unsafe') {
      return (
        <span
          className={cn(
            'aui-md-a-unsafe underline decoration-dotted',
            className,
          )}
        >
          {children}
        </span>
      );
    }
    const newTab = policy.kind === 'new-tab';
    return (
      <a
        {...props}
        href={policy.href}
        target={newTab ? '_blank' : undefined}
        rel={newTab ? 'noopener noreferrer' : undefined}
        className={cn(MARKDOWN_LINK_CLASS, className)}
      >
        {children}
        {newTab && <NewTabHint />}
      </a>
    );
  },
  img: ({ src, alt, className, ...props }) => {
    if (!isRenderableImageSrc(src)) {
      return <MarkdownImageFallback src={src} alt={alt} />;
    }
    // next/image needs a host allowlist, and the model picks the host.
    return (
      <img
        {...props}
        src={src}
        alt={alt ?? ''}
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        className={cn('aui-md-img max-w-full rounded-md', className)}
      />
    );
  },
  blockquote: ({ className, ...props }) => (
    <blockquote
      className={cn(
        'aui-md-blockquote text-muted-foreground border-border my-4 border-s-2 ps-4 first:mt-0 last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  ul: ({ className, ...props }) => (
    <ul className={cn(LIST, 'aui-md-ul list-disc', className)} {...props} />
  ),
  ol: ({ className, ...props }) => (
    <ol className={cn(LIST, 'aui-md-ol list-decimal', className)} {...props} />
  ),
  hr: ({ className, ...props }) => (
    <hr
      className={cn(
        'aui-md-hr border-border my-7 first:mt-0 last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  table: ({ className, ...props }) => (
    <div className="aui-md-table-wrapper my-4 max-w-full overflow-x-auto first:mt-0 last:mb-0">
      <table className={cn('aui-md-table', className)} {...props} />
    </div>
  ),
  th: ({ className, ...props }) => (
    <th
      className={cn(
        'aui-md-th text-ui border-border border-b py-2 pr-6 pl-0 text-start font-semibold [[align=center]]:text-center [[align=right]]:text-right',
        className,
      )}
      {...props}
    />
  ),
  td: ({ className, ...props }) => (
    <td
      className={cn(
        'aui-md-td text-body py-2.5 pr-6 pl-0 text-start [[align=center]]:text-center [[align=right]]:text-right [[align=right]]:tabular-nums',
        className,
      )}
      {...props}
    />
  ),
  tr: ({ className, ...props }) => (
    <tr
      className={cn(
        'aui-md-tr border-border-hairline [tbody>&]:border-b [tbody>&:last-child]:border-b-0',
        className,
      )}
      {...props}
    />
  ),
  li: ({ className, ...props }) => (
    <li className={cn('aui-md-li', className)} {...props} />
  ),
  strong: ({ className, ...props }) => (
    <strong
      className={cn('aui-md-strong font-semibold', className)}
      {...props}
    />
  ),
  sup: ({ className, ...props }) => (
    <sup
      className={cn(
        'aui-md-sup [&>a]:text-caption [&>a]:no-underline',
        className,
      )}
      {...props}
    />
  ),
  pre: ({ className, ...props }) => (
    <pre
      className={cn(
        'aui-md-pre bg-surface-recessed mb-4 overflow-x-auto rounded-b-lg border border-t-0 px-4 py-3 font-mono text-code last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  code: function Code({ className, ...props }) {
    const isCodeBlock = useIsMarkdownCodeBlock();
    return (
      <code
        className={cn(
          !isCodeBlock &&
            'aui-md-inline-code bg-surface-recessed rounded-sm px-1 py-px font-mono text-code',
          className,
        )}
        {...props}
      />
    );
  },
  // Only `remarkSourceNumbers` yields `data`: the markdown's own HTML is never rendered.
  data: ({ value, children }) => (
    <SourceMark number={Number(value)}>{children}</SourceMark>
  ),
  CodeHeader,
  SyntaxHighlighter: CodeBody,
});
