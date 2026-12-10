'use client';

import '@assistant-ui/react-markdown/styles/dot.css';

import {
  type CodeHeaderProps,
  MarkdownTextPrimitive,
  type MarkdownTextPrimitiveProps,
  memoizeMarkdownComponents,
  type SyntaxHighlighterProps,
  useIsMarkdownCodeBlock,
} from '@assistant-ui/react-markdown';
import remarkGfm from 'remark-gfm';
import { type FC, memo, useMemo, useState } from 'react';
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
      remarkPlugins={[remarkGfm]}
      // Body 13 / 21 here, so a report card or a document reads like an answer whatever wraps it.
      className="aui-md text-sm leading-relaxed"
      components={markdownComponents}
      componentsByLanguage={stableComponentsByLanguage}
      defer
    />
  );
};

export const MarkdownText = memo(MarkdownTextImpl);

/**
 * The header of a code block in the reply: language and "Copy"; the visualization block reuses it. With the `pre`
 * under it, it draws one recessed box with radius md and no rule of its own between them (TH-01).
 */
export const CodeHeader: FC<CodeHeaderProps> = ({ language, code }) => {
  const t = useTranslations('chat');
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const onCopy = () => {
    if (!code || isCopied) return;
    void copyToClipboard(code);
  };

  return (
    <div className="aui-code-header-root bg-surface-recessed mt-2 flex items-center justify-between rounded-t-md border border-b-0 pt-1.5 pr-1.5 pl-3 first:mt-0">
      <span className="aui-code-header-language text-muted-foreground font-mono text-xs uppercase">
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

/**
 * The ordinary code block of the reply — header with "Copy", then the code — for a fragment of a language the reply
 * draws itself (`inline-vis`, `report`) when it cannot draw it.
 */
export function PlainCodeBlock({
  node,
  components: { Pre, Code },
  code,
  language,
}: Pick<SyntaxHighlighterProps, 'node' | 'components' | 'code'> & {
  language: string;
}) {
  return (
    <>
      <CodeHeader node={node} language={language} code={code} />
      <Pre>
        <Code node={node}>{code}</Code>
      </Pre>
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
        className="aui-md-a text-primary hover:text-primary/80 underline underline-offset-2"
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

const defaultComponents = memoizeMarkdownComponents({
  h1: ({ className, ...props }) => (
    <h1
      className={cn(
        'aui-md-h1 max-w-(--prose-max-width) mt-4 mb-2 scroll-m-20 text-lg font-semibold first:mt-0 last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  h2: ({ className, ...props }) => (
    <h2
      className={cn(
        'aui-md-h2 max-w-(--prose-max-width) mt-4 mb-2 scroll-m-20 text-base font-semibold first:mt-0 last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  h3: ({ className, ...props }) => (
    <h3
      className={cn(
        'aui-md-h3 max-w-(--prose-max-width) mt-3 mb-2 scroll-m-20 text-sm font-semibold first:mt-0 last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  h4: ({ className, ...props }) => (
    <h4
      className={cn(
        'aui-md-h4 max-w-(--prose-max-width) mt-3 mb-1 scroll-m-20 text-sm font-medium first:mt-0 last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  h5: ({ className, ...props }) => (
    <h5
      className={cn(
        'aui-md-h5 max-w-(--prose-max-width) text-muted-foreground mt-2 mb-1 text-sm font-semibold uppercase first:mt-0 last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  h6: ({ className, ...props }) => (
    <h6
      className={cn(
        'aui-md-h6 max-w-(--prose-max-width) text-muted-foreground mt-2 mb-1 text-xs font-semibold uppercase first:mt-0 last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  p: ({ className, ...props }) => (
    <p
      className={cn(
        'aui-md-p max-w-(--prose-max-width) mb-2 leading-relaxed last:mb-0',
        className,
      )}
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
        className={cn(
          'aui-md-a text-primary hover:text-primary/80 underline underline-offset-2',
          className,
        )}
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
        'aui-md-blockquote max-w-(--prose-max-width) text-muted-foreground my-2 border-s-2 ps-3',
        className,
      )}
      {...props}
    />
  ),
  ul: ({ className, ...props }) => (
    <ul
      className={cn(
        'aui-md-ul max-w-(--prose-max-width) mb-2 ps-5 list-disc last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  ol: ({ className, ...props }) => (
    <ol
      className={cn(
        'aui-md-ol max-w-(--prose-max-width) mb-2 ps-5 list-decimal last:mb-0',
        className,
      )}
      {...props}
    />
  ),
  hr: ({ className, ...props }) => (
    <hr className={cn('aui-md-hr my-4', className)} {...props} />
  ),
  table: ({ className, ...props }) => (
    <div className="aui-md-table-wrapper my-2 max-w-full overflow-x-auto">
      <table className={cn('aui-md-table border', className)} {...props} />
    </div>
  ),
  th: ({ className, ...props }) => (
    <th
      className={cn(
        'aui-md-th bg-surface-recessed border px-2 py-1 text-start font-medium [[align=center]]:text-center [[align=right]]:text-right',
        className,
      )}
      {...props}
    />
  ),
  td: ({ className, ...props }) => (
    <td
      className={cn(
        'aui-md-td border px-2 py-1 text-start [[align=center]]:text-center [[align=right]]:text-right',
        className,
      )}
      {...props}
    />
  ),
  tr: ({ className, ...props }) => (
    <tr className={cn('aui-md-tr', className)} {...props} />
  ),
  li: ({ className, ...props }) => (
    <li
      className={cn('aui-md-li mb-1 leading-relaxed last:mb-0', className)}
      {...props}
    />
  ),
  strong: ({ className, ...props }) => (
    <strong
      className={cn('aui-md-strong font-semibold', className)}
      {...props}
    />
  ),
  sup: ({ className, ...props }) => (
    <sup
      className={cn('aui-md-sup [&>a]:text-xs [&>a]:no-underline', className)}
      {...props}
    />
  ),
  pre: ({ className, ...props }) => (
    <pre
      className={cn(
        'aui-md-pre bg-surface-recessed mb-2 overflow-x-auto rounded-b-md border border-t-0 px-3 pt-1 pb-3 font-mono text-code last:mb-0',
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
            'aui-md-inline-code bg-surface-recessed rounded-sm px-1.5 py-0.5 font-mono text-xs',
          className,
        )}
        {...props}
      />
    );
  },
  CodeHeader,
});
