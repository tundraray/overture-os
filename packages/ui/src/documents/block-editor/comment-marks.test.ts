import { expect, it } from 'vitest';

import { openEditor } from '../../testing/document-edits';

const TEXT =
  '# Plan\n\nThe **queue** grew.\n\n$$\nx^2\n$$\n\n- The queue grew.\n- The end.\n';

/** The words under a range of the document. */
const wordsAt = (
  { view }: Awaited<ReturnType<typeof openEditor>>,
  range: { from: number; to: number } | null,
): string | null =>
  range === null
    ? null
    : view.state.doc.textBetween(range.from, range.to, '\n');

// Catches: a mark that stands on other words than the comment's, off by the blocks, the formats or the formula before it, and
//   a comment on the second of two equal phrases marked on the first.
it('a comment on a selected phrase marks the same words, and follows them while the text above is edited', async () => {
  const editor = await openEditor(TEXT);
  const { view, comments } = editor;
  let last = 0;

  view.state.doc.descendants((node, pos) => {
    const at = node.text?.indexOf('queue grew') ?? -1;
    if (at !== -1) last = pos + at;
  });

  const selected = { from: last, to: last + 'queue grew'.length };

  const place = comments.placeOf(selected);

  expect(place).toMatchObject({
    quote: 'queue grew',
    before: 'Plan\nThe queue grew.\nThe ',
    after: '.\nThe end.',
  });

  if (place === null) return;

  comments.show([{ ...place, id: 'c1', marked: true }]);
  expect(comments.rangeOf('c1')).toMatchObject(selected);
  expect(editor.element.querySelector('mark')?.textContent).toBe('queue grew');

  view.dispatch(view.state.tr.insertText('New ', 1));
  expect(wordsAt(editor, comments.rangeOf('c1'))).toBe('queue grew');
  editor.destroy();
});
