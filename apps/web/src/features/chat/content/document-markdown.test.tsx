import { act, render } from '@testing-library/react';
import { AssistantRuntimeProvider, useLocalRuntime } from '@assistant-ui/react';
import type { ReactNode } from 'react';
import { expect, it } from 'vitest';
import { TestIntlProvider } from '@/test/intl';
import { ArrivingMarkdown, DocumentMarkdown } from './document-markdown';

function Runtime({ children }: { children: ReactNode }) {
  const runtime = useLocalRuntime({ run: async () => ({ content: [] }) });
  return (
    <TestIntlProvider>
      <AssistantRuntimeProvider runtime={runtime}>
        {children}
      </AssistantRuntimeProvider>
    </TestIntlProvider>
  );
}

// Catches: a card or a document that stays on its first characters while the text behind it grows.
it.each([
  ['ArrivingMarkdown', ArrivingMarkdown],
  ['DocumentMarkdown', DocumentMarkdown],
])('%s shows each longer text at once', async (_, Markdown) => {
  const { container, rerender } = render(<Markdown text="Tea" />, {
    wrapper: Runtime,
  });
  for (const text of [
    'Tea came',
    'Tea came from China',
    'Tea came from China.',
  ]) {
    await act(async () => rerender(<Markdown text={text} />));
    expect(container).toHaveTextContent(text, { normalizeWhitespace: true });
  }
});
