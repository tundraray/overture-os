'use client';

import { memo, type FC, type ComponentProps } from 'react';
import { type CodeHeaderProps } from '@assistant-ui/react-markdown';
import {
  ACTION_BUTTON_CLASS,
  CopyAction,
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
