'use client';

import { cn } from './utils';
import { LINK_CLASS, UNSAFE_LINK_CLASS } from './markdown-classes';
import { MarkdownBody } from './markdown';
import { AnswerLink, AnswerLinkContext } from './answer-link';
import {
  MarkdownWarningContext,
  type MarkdownWarning,
  HighlightedCode,
} from './code-highlight';

import {
  escapeCurrencyDollars,
  type MarkdownTextPrimitiveProps,
  memoizeMarkdownComponents,
  normalizeMathDelimiters,
  type SyntaxHighlighterProps,
} from '@assistant-ui/react-markdown';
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
import {
  TextMessagePartProvider,
  useAuiState,
  type TextMessagePartProps,
} from '@assistant-ui/react';
import { useTranslations } from 'use-intl';

import { linkPolicy } from './markdown-policy';
import { SourceMark } from './source-link';

type Header = NonNullable<
  MarkdownTextPrimitiveProps['components']
>['CodeHeader'];
const CodeHeaderContext = createContext<Header>(undefined);

type MarkdownTextProps = Partial<TextMessagePartProps> & {
  warn?: MarkdownWarning;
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
function useMathPlugins(warn: MarkdownWarning | undefined): MathPlugins | null {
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
        warn?.('chat answer: formulas not loaded', { error });
      },
    );
    return () => {
      current = false;
    };
  }, [hasFormula, math, warn]);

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
  warn,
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
  const math = useMathPlugins(warn);

  return (
    <CodeHeaderContext value={stableComponents?.CodeHeader}>
      <MarkdownWarningContext value={warn}>
        <MarkdownBody
          remarkPlugins={[
            ...(math?.MATH_REMARK_PLUGINS ?? []),
            remarkSourceNumbers,
          ]}
          rehypePlugins={math?.MATH_REHYPE_PLUGINS}
          preprocess={preprocessMath}
          containerComponent={StatusContainer}
          components={markdownComponents}
          componentsByLanguage={stableComponentsByLanguage}
          // The smooth reveal evens out text still arriving: the first text shows at once, a finished answer opens whole,
          // and reduced motion turns it off.
          smooth={!atOnce}
          defer={!atOnce}
        />
      </MarkdownWarningContext>
    </CodeHeaderContext>
  );
};

export const MarkdownText = memo(MarkdownTextImpl);

/** The body of a code block: the code coloured by Shiki inside the reply's `pre`. */
export const CodeBody: FC<SyntaxHighlighterProps> = ({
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

const NewTabHint: FC = () => {
  const t = useTranslations('chat');
  if (useContext(AnswerLinkContext)) return null;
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
      <AnswerLink policy={policy} className={LINK_CLASS}>
        {alt ? t('link', { alt }) : t('linkNoAlt')}
        <NewTabHint />
      </AnswerLink>
    );
  }
  return (
    <span className="aui-md-img-unavailable text-muted-foreground">
      {alt ? t('unavailable', { alt }) : t('unavailableNoAlt')}
    </span>
  );
};

const defaultComponents = memoizeMarkdownComponents({
  a: ({ className, href, children, ...props }) => {
    const policy = linkPolicy(href);
    if (policy.kind === 'unsafe') {
      return (
        <span className={cn(UNSAFE_LINK_CLASS, className)}>{children}</span>
      );
    }
    return (
      <AnswerLink
        {...props}
        policy={policy}
        className={cn(LINK_CLASS, className)}
      >
        {children}
        {policy.kind === 'new-tab' && <NewTabHint />}
      </AnswerLink>
    );
  },
  img: ({ src, alt }) => <MarkdownImageFallback src={src} alt={alt} />,
  // Only `remarkSourceNumbers` yields `data`: the markdown's own HTML is never rendered.
  data: ({ value, children }) => (
    <SourceMark number={Number(value)}>{children}</SourceMark>
  ),
  SyntaxHighlighter: CodeBody,
});

export function MarkdownAnswer({
  text,
  running,
  CodeHeader,
  componentsByLanguage,
}: {
  componentsByLanguage?: MarkdownTextPrimitiveProps['componentsByLanguage'];
  text: string;
  running: boolean;
  CodeHeader: NonNullable<
    MarkdownTextPrimitiveProps['components']
  >['CodeHeader'];
}) {
  return (
    <TextMessagePartProvider text={text} isRunning={running}>
      <MarkdownText
        components={{ CodeHeader }}
        componentsByLanguage={componentsByLanguage}
        atOnce
      />
    </TextMessagePartProvider>
  );
}

export function PlainCodeBlock(props: SyntaxHighlighterProps) {
  const CodeHeader = useContext(CodeHeaderContext);
  return (
    <>
      {CodeHeader && (
        <CodeHeader
          node={props.node}
          language={props.language}
          code={props.code}
        />
      )}
      <CodeBody {...props} />
    </>
  );
}
