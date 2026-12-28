'use client';

import { memo, type FC, type ComponentProps } from 'react';
import {
  type CodeHeaderProps,
  type SyntaxHighlighterProps,
} from '@assistant-ui/react-markdown';
import {
  ACTION_BUTTON_CLASS,
  CopyAction,
  CodeBody,
  CodeHeading,
  MarkdownText as SharedMarkdownText,
} from '@overture-os/ui';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { logger } from '@/lib/logger';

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
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const onCopy = () => {
    const code = readCode();
    if (!code || isCopied) return;
    void copyToClipboard(code);
  };

  return (
    <CodeHeading language={language}>
      <CopyAction
        onCopy={onCopy}
        copied={isCopied}
        className={ACTION_BUTTON_CLASS}
      />
    </CodeHeading>
  );
}

const CodeHeader: FC<CodeHeaderProps> = ({ language, code }) => (
  <CodeBlockHeader language={language} readCode={() => code} />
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

export const MarkdownText = memo(function MarkdownText({
  components,
  ...props
}: ComponentProps<typeof SharedMarkdownText>) {
  return (
    <SharedMarkdownText
      {...props}
      components={{ CodeHeader, ...components }}
      warn={logger.warn}
    />
  );
});
