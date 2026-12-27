'use client';

import { useMemo, type ReactNode } from 'react';
import { TextMessagePartProvider } from '@assistant-ui/react';
import {
  MarkdownTextPrimitive,
  type MarkdownTextPrimitiveProps,
  memoizeMarkdownComponents,
  useIsMarkdownCodeBlock,
} from '@assistant-ui/react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from './utils';
import {
  BLOCKQUOTE_CLASS,
  BULLET_LIST_CLASS,
  CODE_BLOCK_CLASS,
  HEADING_CLASSES,
  INLINE_CODE_CLASS,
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
} from './markdown-classes';

const blocks = memoizeMarkdownComponents({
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
});

export function MarkdownBody({
  components,
  remarkPlugins,
  ...props
}: MarkdownTextPrimitiveProps) {
  const styled = useMemo(() => ({ ...blocks, ...components }), [components]);
  return (
    <MarkdownTextPrimitive
      {...props}
      className="aui-md text-reading"
      components={styled}
      remarkPlugins={[remarkGfm, ...(remarkPlugins ?? [])]}
    />
  );
}

export function CodeHeading({
  language,
  children,
}: {
  language: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="aui-code-header-root bg-surface-recessed mt-4 flex h-9 items-center justify-between rounded-t-lg border border-b-0 pr-1 pl-4 first:mt-0">
      <span className="aui-code-header-language text-muted-foreground text-caption">
        {language}
      </span>
      {children}
    </div>
  );
}

// Locally rendered answers expose no remote navigation or image requests.
const localComponents = memoizeMarkdownComponents({
  a: ({ children }) => <span>{children}</span>,
  img: ({ alt }) => <span>{alt}</span>,
});

export function MarkdownAnswer({
  text,
  running,
  CodeHeader,
}: {
  text: string;
  running: boolean;
  CodeHeader: NonNullable<
    MarkdownTextPrimitiveProps['components']
  >['CodeHeader'];
}) {
  const components = useMemo(
    () => ({ ...localComponents, CodeHeader }),
    [CodeHeader],
  );
  return (
    <TextMessagePartProvider text={text} isRunning={running}>
      <MarkdownBody components={components} smooth={false} defer={false} />
    </TextMessagePartProvider>
  );
}
