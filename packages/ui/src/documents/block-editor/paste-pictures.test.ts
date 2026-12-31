import { TextSelection } from '@milkdown/kit/prose/state';
import { expect, it } from 'vitest';

import { openEditor } from '../../testing/document-edits';

type Clipboard = { text?: string; html?: string; files?: File[] };

/** The browser's paste event; jsdom has none with data. */
const pasteOf = ({ text = '', html = '', files = [] }: Clipboard): Event =>
  Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
    clipboardData: {
      getData: (type: string) =>
        ({ 'text/plain': text, 'text/html': html })[type] ?? '',
      files,
    },
  });

// Catches: a picture of the clipboard gets into the document, takes the pasted or the selected text away or goes
//   without a notice.
it.each<[title: string, clipboard: Clipboard, saved: string, notices: number]>([
  [
    'HTML: the text stays, the picture and its line go',
    {
      text: 'One Two',
      html: '<p>One</p><p><img src="https://a.test/x.png" alt="x"></p><ul><li>Two<img src="data:image/png;base64,AA=="></li></ul>',
    },
    'Start\n\nOne\n\n- Two\n',
    1,
  ],
  [
    'Markdown: the same',
    { text: 'One\n\n![x](https://a.test/x.png)\n\n| A |\n| - |\n| 1 |' },
    'Start\n\nOne\n\n| A |\n| :- |\n| 1 |\n',
    1,
  ],
  [
    'only a picture in HTML',
    { html: '<img src="https://a.test/x.png">' },
    'Start\n\nold\n',
    1,
  ],
  [
    'only a picture in Markdown',
    { text: '![x](https://a.test/x.png)' },
    'Start\n\nold\n',
    1,
  ],
  [
    'only a picture file',
    { files: [new File(['x'], 'x.png', { type: 'image/png' })] },
    'Start\n\nold\n',
    1,
  ],
  [
    'no picture: nothing is said',
    { text: 'One', html: '<h2>One</h2>' },
    'Start\n\n## One\n',
    0,
  ],
])('a paste of %s', async (_title, clipboard, saved, notices) => {
  let said = 0;

  const editor = await openEditor('Start\n\nold\n', () => {
    said += 1;
  });

  const { view } = editor;
  const { tr, doc } = view.state;

  view.dispatch(
    tr.setSelection(TextSelection.between(doc.resolve(8), doc.resolve(11))),
  );

  view.dom.dispatchEvent(pasteOf(clipboard));

  expect(editor.markdown()).toBe(saved);
  expect(said).toBe(notices);
  editor.destroy();
});
