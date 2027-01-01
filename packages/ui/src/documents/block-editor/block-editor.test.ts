import type { EditorView } from '@milkdown/kit/prose/view';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { documentWithEditedBlock } from '../../testing/any-document';
import {
  addCopyAfter,
  moveUp,
  openEditor,
  removeNode,
  typeAfter,
} from '../../testing/document-edits';

import type { BlockEditor } from './block-editor';
import { chooseBlock, moveBlock } from './block-edits';

const TABLE = `| Hour | Errors |
|:--|--:|
| 14:00 | 70 |
|15:00|  12  |
| 16:00 | 3 |
`;

const NUMBERS = `1. First
2. Second
3. Third
`;

/** Moves a block of the document to another place among them. */
function moveTo(view: EditorView, from: number, to: number): void {
  const pos = view.state.doc.resolve(0).posAtIndex(from);

  const tr = moveBlock(
    view.state,
    { pos, node: view.state.doc.child(from) },
    to,
  );

  if (tr === null) throw new Error('the block did not move');

  view.dispatch(tr);
}

/** Types a character as the browser reports it, so the editor's plugins hear it. */
function press(view: EditorView, character: string): void {
  const { from, to } = view.state.selection;
  const insertion = () => view.state.tr.insertText(character, from, to);

  const taken = view.someProp('handleTextInput', (handle) =>
    handle(view, from, to, character, insertion),
  );

  if (!taken) view.dispatch(insertion());
}

const typing =
  (after: string, typed: string) =>
  (view: EditorView): void =>
    typeAfter(view, after, typed);

/** The lines of a document; the edited one without its spaces, cell borders and the mark of a line break at its end. */
const linesOf = (markdown: string): string[] =>
  markdown
    .split('\n')
    .map((line) =>
      line.includes('Edited') ? line.replaceAll(/[ |]|\\$/g, '') : line,
    );

/** A document, one edit of it, and the Markdown it is saved as. */
const cases: [
  title: string,
  source: string,
  edit: (view: EditorView, editor: BlockEditor) => void,
  saved: string,
][] = [
  [
    'typed markup stays the typed characters',
    'Start',
    typing('Start', ' 2*3*4 [a](b) $x$ \\(x\\) \\[y\\]'),
    'Start 2\\*3\\*4 [a]&#40;b) \\$x\\$ &#92;(x&#92;) &#92;[y&#92;]',
  ],
  [
    'a space at the end of a cell, which Markdown does not hold: the table stays',
    TABLE,
    typing('70', ' '),
    TABLE,
  ],
  [
    'an added row is the only new line',
    TABLE,
    (view) => addCopyAfter(view, 'table_row', '15:00', 'new'),
    TABLE.replace('|  12  |\n', '|  12  |\n| new | new |\n'),
  ],
  [
    'a removed numbered item renumbers only the ones after it',
    NUMBERS,
    (view) => removeNode(view, 'list_item', 'Second'),
    '1. First\n2. Third\n',
  ],
  [
    'a moved item: the others stay',
    '-   One\n-   Two\n-   Three\n',
    (view) => moveUp(view, 'list_item', 'Two'),
    '-   Two\n- One\n-   Three\n',
  ],
  [
    'markup the editor cannot format, moved up, keeps its source',
    `Intro *one*\n\n${TABLE}\n<div>\n  <b>raw</b>\n</div>\n\nEnd\n`,
    (view) => moveTo(view, 2, 0),
    `<div>\n  <b>raw</b>\n</div>\n\nIntro *one*\n\n${TABLE}\nEnd\n`,
  ],
  [
    'a slash typed at the chosen first block does not replace it',
    '# Title\n\nText\n',
    (view) => {
      view.dispatch(chooseBlock(view.state.tr, 0));
      press(view, '/');
    },
    '# Title\n\nText\n',
  ],
  [
    "a block dragged while the agent's text comes in is the one put down",
    'One\n\nTwo\n\nThree\n',
    (view, { blocks, replaceSaved }) => {
      blocks.drag(view.state.doc.resolve(0).posAtIndex(1));
      replaceSaved('Zero\n\nOne\n\nTwo\n\nThree\n');
      const dragged = blocks.dragged();
      if (dragged === null) throw new Error('the dragged block is lost');

      blocks.drop(dragged, 0);
    },
    'Two\n\nZero\n\nOne\n\nThree\n',
  ],
  [
    'a formula that starts a line keeps the line break above it',
    'One\\\n$x_1$ two\n',
    typing('two', '!'),
    'One\\\n$x_1$ two!\n',
  ],
  [
    'a line of a formula in an item keeps the greater-than sign it starts with',
    '- Title\n  ===\n\n   \\[\n  > x\n   \\]\n',
    typing('Title', '!'),
    '- # Title!\n\n  \\[\n  > x\n  \\]\n',
  ],
  [
    'a task that is a formula alone keeps its checkbox',
    '* [ ] $x_1$\n* [x] Done\n',
    typing('Done', '!'),
    '* [ ] $x_1$\n* [x] Done!\n',
  ],
  [
    'a table of a header alone gets no row',
    '| Hour | Errors |\n|:--|--:|\n',
    typing('Hour', 's'),
    '| Hours | Errors |\n|:--|--:|\n',
  ],
  [
    'characters like a stand-in for a formula do not become the formula beside them',
    'Icons \uE000\uE100\uE500, &#xE900;\uE100\uE500 and $x_1$\uE001 here\n',
    typing('here', '!'),
    'Icons \uE000\uE100\uE500, \uE900\uE100\uE500 and $x_1$\uE001 here!\n',
  ],
];

describe('the Markdown of an edited document', () => {
  it.each(cases)('%s', async (_title, source, edit, saved) => {
    const editor = await openEditor(source);

    edit(editor.view, editor);

    expect(editor.markdown()).toBe(saved);
    editor.destroy();
  });

  it('has every line the user did not edit as it was, and is the source without an edit or after undo', async () => {
    await fc.assert(
      fc.asyncProperty(documentWithEditedBlock, async (source) => {
        const editor = await openEditor(source);

        try {
          expect(editor.markdown()).toBe(source);

          // Markup left open at the start, as a code fence, can take the blocks after it in.
          const texts = editor.view.state.doc.children.map(
            ({ textContent }) => textContent,
          );

          fc.pre(
            texts.some(
              (text, at) => text === 'Above' && texts[at + 2] === 'Below',
            ),
          );

          typeAfter(editor.view, 'Edited', '!');

          expect(linesOf(editor.markdown())).toEqual(
            linesOf(source.replace('Edited', 'Edited!')),
          );

          editor.undo();
          expect(editor.markdown()).toBe(source);
        } finally {
          editor.destroy();
        }
      }),
      { numRuns: 60 },
    );
  });
});
