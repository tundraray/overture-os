import {
  AnswerLinkContext,
  DocumentMarkupContext,
  BlockEditorView,
} from '@overture-os/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { DocumentMarkdown } from '@/features/chat/content/document-markdown';
import { CodeBlockHeader } from '@/features/chat/content/markdown-text';
import { openEditor } from '@/test/document-edits';
import { fireEvent, render, screen } from '@/test/render';

afterEach(() => vi.restoreAllMocks());

// Catches: a document's link opened past the Desktop link handler, where it does nothing or changes the page address.
it('hands the links of a document to the platform and keeps the page address', async () => {
  const browserOpen = vi.spyOn(window, 'open').mockReturnValue(null);
  const opened: string[] = [];
  const editor = await openEditor(
    '[site](https://example.com/a) [mail](mailto:a@example.com) [part](#part)\n',
  );
  const view = (
    <DocumentMarkupContext
      value={{ Markdown: DocumentMarkdown, CodeHeader: CodeBlockHeader }}
    >
      <BlockEditorView editor={editor} />
    </DocumentMarkupContext>
  );
  const press = (name: string) =>
    fireEvent.click(screen.getByText(name), { ctrlKey: true });
  const { rerender } = render(
    <AnswerLinkContext value={(href) => void opened.push(href)}>
      {view}
    </AnswerLinkContext>,
  );

  press('site');
  press('mail');
  press('part');
  expect(opened).toEqual(['https://example.com/a', 'mailto:a@example.com']);
  expect(browserOpen).not.toHaveBeenCalled();
  expect(window.location.hash).toBe('');

  rerender(<AnswerLinkContext value={null}>{view}</AnswerLinkContext>);
  press('site');
  expect(browserOpen).toHaveBeenCalledWith(
    'https://example.com/a',
    '_blank',
    'noopener,noreferrer',
  );
  editor.destroy();
});
