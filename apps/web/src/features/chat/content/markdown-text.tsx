'use client';

import '@assistant-ui/react-markdown/styles/dot.css';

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
import remarkGfm from 'remark-gfm';
import {
  type ComponentProps,
  type FC,
  createContext,
  memo,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useAuiState, type TextMessagePartProps } from '@assistant-ui/react';
import { CheckIcon, CopyIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { linkPolicy, linkProps } from '@/features/chat/content/markdown-policy';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';
import { ACTION_BUTTON_CLASS } from '@/features/chat/thread/message-action';
import { HighlightedCode } from './code-highlight';
import {
  BLOCKQUOTE_CLASS,
  BULLET_LIST_CLASS,
  CODE_BLOCK_CLASS,
  HEADING_CLASSES,
  INLINE_CODE_CLASS,
  LINK_CLASS,
  LIST_ITEM_CLASS,
  ORDERED_LIST_CLASS,
  PARAGRAPH_CLASS,
  RULE_CLASS,
  STRONG_CLASS,
  TABLE_CELL_CLASS,
  TABLE_CLASS,
  TABLE_HEADER_CLASS,
  TABLE_ROW_CLASS,
  TABLE_WRAPPER_CLASS,
  UNSAFE_LINK_CLASS,
} from './markdown-classes';
import { SourceMark } from './source-link';

type MarkdownTextProps = Partial<TextMessagePartProps> & {
  components?: Parameters<typeof memoizeMarkdownComponents>[0];
  componentsByLanguage?: MarkdownTextPrimitiveProps['componentsByLanguage'];
  /**
   * Every new text is drawn at once: neither the smooth reveal nor the deferred drawing of an answer, which both hold
   * back a text that a provider gives again and again.
   */
  atOnce?: boolean;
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

export type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
};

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

/**
 * The text the markdown is parsed from: `\(…\)`, `\[…\]` and the like become dollar math, and a price such as
 * "$5 to $10" stays text. A fragment's node offsets count in this text, so whoever slices by them slices it too.
 */
export const preprocessMath = (text: string) =>
  escapeCurrencyDollars(normalizeMathDelimiters(text));

type MathPlugins = typeof import('./markdown-math');

/** Kept for the page's life once loaded: a formula opened later is drawn at once. */
let loadedMath: MathPlugins | null = null;

/** Dollar math or a `math` fence; a dollar inside code matches too, which only loads KaTeX without need. */
const FORMULA = /(?<!\\)\$|(?:`{3}|~{3}) *math\b/;

/** The formula plugins, loaded by the first text with a formula; `null` until then, and the formula shows as its source. */
function useMathPlugins(): MathPlugins | null {
  const partText = useAuiState((s) =>
    s.part.type === 'text' || s.part.type === 'reasoning' ? s.part.text : '',
  );
  const hasFormula = useMemo(
    () => FORMULA.test(preprocessMath(partText)),
    [partText],
  );
  const [math, setMath] = useState(loadedMath);

  useEffect(() => {
    if (!hasFormula || math !== null) return;
    let current = true;
    import('./markdown-math').then(
      (loaded) => {
        loadedMath = loaded;
        if (current) setMath(loaded);
      },
      (error: unknown) => {
        logger.warn('chat answer: formulas not loaded', { error });
      },
    );
    return () => {
      current = false;
    };
  }, [hasFormula, math]);

  return math;
}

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
  atOnce = false,
}) => {
  const stableComponents = useShallowStable(components);
  const stableComponentsByLanguage = useShallowStable(componentsByLanguage);
  const markdownComponents = useMemo(() => {
    if (!stableComponents) return defaultComponents;
    return {
      ...defaultComponents,
      ...memoizeMarkdownComponents(stableComponents),
    };
  }, [stableComponents]);
  const math = useMathPlugins();

  return (
    <MarkdownTextPrimitive
      remarkPlugins={[
        remarkGfm,
        ...(math?.MATH_REMARK_PLUGINS ?? []),
        remarkSourceNumbers,
      ]}
      rehypePlugins={math?.MATH_REHYPE_PLUGINS}
      preprocess={preprocessMath}
      // The answer text (foundations, Typography): Reading here, so a report or a document reads like an answer whatever
      // wraps it. Its blocks stand in normal flow, so the larger of two neighbouring gaps wins.
      className="aui-md text-reading"
      containerComponent={StatusContainer}
      components={markdownComponents}
      componentsByLanguage={stableComponentsByLanguage}
      // The smooth reveal evens out text still arriving: the first text shows at once, a finished answer opens whole,
      // and reduced motion turns it off.
      smooth={!atOnce}
      defer={!atOnce}
    />
  );
};

export const MarkdownText = memo(MarkdownTextImpl);

/**
 * The header of a code block in the reply, a 36 px row: language in Caption and "Copy"; the visualization block reuses
 * it. With the `pre` under it, it draws one recessed box with a 1 px border and radius lg (foundations, code, formulas
 * and diagrams in an answer).
 */
export function CodeBlockHeader({
  language,
  readCode,
}: {
  language: string | undefined;
  /** The code at the press: the block editor's code changes under the header. */
  readCode: () => string | undefined;
}) {
  const t = useTranslations('chat');
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const onCopy = () => {
    const code = readCode();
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
}

const CodeHeader: FC<CodeHeaderProps> = ({ language, code }) => (
  <CodeBlockHeader language={language} readCode={() => code} />
);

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

const NewTabHint: FC = () => {
  const t = useTranslations('chat');
  return <span className="sr-only"> {t('newTab')}</span>;
};

type MarkdownImageFallbackProps = {
  src: unknown;
  alt: string | undefined;
};

/**
 * Stands in for every image of the text: the model picks the address, and fetching it could carry the conversation's
 * data away. A new-tab link when the source is a safe link, a placeholder otherwise.
 */
const MarkdownImageFallback: FC<MarkdownImageFallbackProps> = ({
  src,
  alt,
}) => {
  const t = useTranslations('chat.markdownImage');
  const policy = linkPolicy(typeof src === 'string' ? src : undefined);
  if (policy.kind === 'new-tab') {
    return (
      <a {...linkProps(policy)} className={LINK_CLASS}>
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

const defaultComponents = memoizeMarkdownComponents({
  h1: ({ className, ...props }) => (
    <h1 className={cn(HEADING_CLASSES[0], className)} {...props} />
  ),
  h2: ({ className, ...props }) => (
    <h2 className={cn(HEADING_CLASSES[1], className)} {...props} />
  ),
  h3: ({ className, ...props }) => (
    <h3 className={cn(HEADING_CLASSES[2], className)} {...props} />
  ),
  h4: ({ className, ...props }) => (
    <h4 className={cn(HEADING_CLASSES[3], className)} {...props} />
  ),
  h5: ({ className, ...props }) => (
    <h5 className={cn(HEADING_CLASSES[4], className)} {...props} />
  ),
  h6: ({ className, ...props }) => (
    <h6 className={cn(HEADING_CLASSES[5], className)} {...props} />
  ),
  p: ({ className, ...props }) => (
    <p className={cn(PARAGRAPH_CLASS, className)} {...props} />
  ),
  a: ({ className, href, children, ...props }) => {
    const policy = linkPolicy(href);
    if (policy.kind === 'unsafe') {
      return (
        <span className={cn(UNSAFE_LINK_CLASS, className)}>{children}</span>
      );
    }
    return (
      <a
        {...props}
        {...linkProps(policy)}
        className={cn(LINK_CLASS, className)}
      >
        {children}
        {policy.kind === 'new-tab' && <NewTabHint />}
      </a>
    );
  },
  img: ({ src, alt }) => <MarkdownImageFallback src={src} alt={alt} />,
  blockquote: ({ className, ...props }) => (
    <blockquote className={cn(BLOCKQUOTE_CLASS, className)} {...props} />
  ),
  ul: ({ className, ...props }) => (
    <ul className={cn(BULLET_LIST_CLASS, className)} {...props} />
  ),
  ol: ({ className, ...props }) => (
    <ol className={cn(ORDERED_LIST_CLASS, className)} {...props} />
  ),
  hr: ({ className, ...props }) => (
    <hr className={cn(RULE_CLASS, className)} {...props} />
  ),
  table: ({ className, ...props }) => (
    <div className={TABLE_WRAPPER_CLASS}>
      <table className={cn(TABLE_CLASS, className)} {...props} />
    </div>
  ),
  th: ({ className, ...props }) => (
    <th className={cn(TABLE_HEADER_CLASS, className)} {...props} />
  ),
  td: ({ className, ...props }) => (
    <td className={cn(TABLE_CELL_CLASS, className)} {...props} />
  ),
  tr: ({ className, ...props }) => (
    <tr className={cn(TABLE_ROW_CLASS, className)} {...props} />
  ),
  li: ({ className, ...props }) => (
    <li className={cn(LIST_ITEM_CLASS, className)} {...props} />
  ),
  strong: ({ className, ...props }) => (
    <strong className={cn(STRONG_CLASS, className)} {...props} />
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
    <pre className={cn(CODE_BLOCK_CLASS, className)} {...props} />
  ),
  code: function Code({ className, ...props }) {
    const isCodeBlock = useIsMarkdownCodeBlock();
    return (
      <code
        className={cn(!isCodeBlock && INLINE_CODE_CLASS, className)}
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
