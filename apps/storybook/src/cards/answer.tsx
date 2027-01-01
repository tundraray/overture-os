import { TextMessagePartProvider } from '@assistant-ui/react';

import { MarkdownText } from '@ui/features/chat/content/markdown-text';
import { visualizationLanguages } from '@ui/features/chat/inline-vis/inline-visualization';

/** The text of an answer, its fenced blocks drawn as in the feed. */
export function Answer({ text }: { text: string }) {
  return (
    <div className="max-w-3xl">
      <TextMessagePartProvider text={text}>
        <MarkdownText componentsByLanguage={visualizationLanguages} />
      </TextMessagePartProvider>
    </div>
  );
}
