import { afterEach, expect, it, vi } from 'vitest';

import { AnswerLinkContext } from '../elements/answer-link';
import {
  fireEvent,
  render,
  screen,
  ShellServicesProvider,
} from '../test-support';
import { openEditor } from '../testing/document-edits';

import { BlockEditorView } from './block-editor-view';

afterEach(() => vi.restoreAllMocks());

// Catches: a document's link opened past the Desktop link handler, where it does nothing or changes the page address.
it('hands the links of a document to the platform and keeps the page address', async () => {
  const browserOpen = vi.spyOn(window, 'open').mockReturnValue(null);
  const opened: string[] = [];

  const editor = await openEditor(
    '[site](https://example.com/a) [mail](mailto:a@example.com) [part](#part)\n',
  );

  const view = <BlockEditorView editor={editor} />;

  const press = (name: string) =>
    fireEvent.click(screen.getByText(name), { ctrlKey: true });

  const { rerender } = render(
    <AnswerLinkContext value={(href) => void opened.push(href)}>
      {view}
    </AnswerLinkContext>,
    { wrapper: ShellServicesProvider },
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
