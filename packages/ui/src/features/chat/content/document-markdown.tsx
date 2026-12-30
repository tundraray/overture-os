'use client';

import { TextMessagePartProvider } from '@assistant-ui/react';
import type { MarkdownTextPrimitiveProps } from '@assistant-ui/react-markdown';

import { Skeleton } from '../../../skeleton';
import { visualizationLanguages } from '../inline-vis/inline-visualization';

import { MarkdownText } from './markdown-text';

/** The Markdown of a document or a file: the answer's look and the visualization code languages. */
export function DocumentMarkdown({ text }: { text: string }) {
  return (
    <TextMessagePartProvider text={text}>
      <MarkdownText componentsByLanguage={visualizationLanguages} atOnce />
    </TextMessagePartProvider>
  );
}

const BlockSkeleton = () => <Skeleton className="my-4 h-24 w-full" />;

/** Every visual block as a skeleton: its source is not whole yet. */
const skeletonLanguages: MarkdownTextPrimitiveProps['componentsByLanguage'] =
  Object.fromEntries(
    Object.entries(visualizationLanguages).map(([language, { CodeHeader }]) => [
      language,
      { CodeHeader, SyntaxHighlighter: BlockSkeleton },
    ]),
  );

/** The Markdown of a document's part while the agent writes it: the document's look in the size of the card. */
export function ArrivingMarkdown({ text }: { text: string }) {
  return (
    <div className="[&_.aui-md]:text-body">
      <TextMessagePartProvider text={text} isRunning>
        <MarkdownText componentsByLanguage={skeletonLanguages} atOnce />
      </TextMessagePartProvider>
    </div>
  );
}
