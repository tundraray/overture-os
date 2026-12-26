import type { EditorView } from '@milkdown/kit/prose/view';
import { describe, expect, it } from 'vitest';
import {
  addCopyAfter,
  moveUp,
  openEditor,
  removeNode,
  typeAfter,
} from '@/test/document-edits';
import { chooseBlock, moveBlock } from './block-edits';
import type { BlockEditor } from './block-editor';

const TABLE = `| Hour | Errors |
|:--|--:|
| 14:00 | 70 |
|15:00|  12  |
| 16:00 | 3 |
`;
const LIST = `*  Payment gate
*  Mail queue
   * Letters
*  Reports
`;
const NUMBERS = `1. First
2. Second
3. Third
`;
const CHART = `- Errors by hour
  \`\`\`inline-vis title="Errors"
  <div>
    chart</div>
  \`\`\`
- Next step
`;

const VISUAL = '~~~inline-vis title="Errors"\n<div>\n\n   chart</div>\n~~~';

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

const nothing = (): void => {};
const typing =
  (after: string, typed: string) =>
  (view: EditorView): void =>
    typeAfter(view, after, typed);

/** A document, one edit of it, and the Markdown it is saved as. */
const cases: Array<
  [
    title: string,
    source: string,
    edit: (view: EditorView, editor: BlockEditor) => void,
    saved: string,
  ]
> = [
  [
    'no edit: every character comes back',
    `Title\n===\n\n${TABLE}\n${LIST}\n${CHART}\n<div>\n<b>raw</b>\n</div>\n\n[a][x], $x_1$ and \\[y\\]\n\n[x]: https://a.test\n`,
    nothing,
    `Title\n===\n\n${TABLE}\n${LIST}\n${CHART}\n<div>\n<b>raw</b>\n</div>\n\n[a][x], $x_1$ and \\[y\\]\n\n[x]: https://a.test\n`,
  ],
  [
    'a source number above a display formula stays a number',
    'Errors grew [1].\n\n\\[\nE = mc^2\n\\]',
    typing('grew', ' fast'),
    'Errors grew fast [1].\n\n\\[\nE = mc^2\n\\]',
  ],
  [
    'typed markup stays the typed characters',
    'Start',
    typing('Start', ' 2*3*4 [a](b) $x$ \\(x\\) \\[y\\]'),
    'Start 2\\*3\\*4 [a]&#40;b) \\$x\\$ &#92;(x&#92;) &#92;[y&#92;]',
  ],
  [
    'money and a formula in one paragraph keep their notation',
    'It costs $5 to $10 when \\(n > 1\\) and $a_1 * b * c$.\n',
    typing('costs', ' about'),
    'It costs about $5 to $10 when \\(n > 1\\) and $a_1 * b * c$.\n',
  ],
  [
    'a cell: the separator row and the other rows stay',
    TABLE,
    typing('70', '0'),
    TABLE.replace('70', '700'),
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
    'a removed row is the only line gone',
    TABLE,
    (view) => removeNode(view, 'table_row', '15:00'),
    TABLE.replace('|15:00|  12  |\n', ''),
  ],
  [
    'an item: its neighbours and the list inside it stay',
    LIST,
    typing('Mail', ' and SMS'),
    LIST.replace('*  Mail', '* Mail and SMS'),
  ],
  [
    'an added item is the only new line',
    '- One\n- Two\n',
    (view) => addCopyAfter(view, 'list_item', 'One', 'New'),
    '- One\n- New\n- Two\n',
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
    'a chart inside an item keeps its source when the item is edited',
    CHART,
    typing('by hour', ', today'),
    CHART.replace('by hour', 'by hour, today'),
  ],
  [
    'a chart that starts an item, a formula and a diagram inside a quote keep theirs',
    '- ```mermaid\n  graph TD\n  ```\n\n  Note\n\n> Quote\n>\n> $$\n> a\n> + b\n> $$\n>\n> ```mermaid\n> graph LR\n> ```\n',
    (view) => {
      typeAfter(view, 'Note', '!');
      typeAfter(view, 'Quote', '!');
    },
    '- ```mermaid\n  graph TD\n  ```\n\n  Note!\n\n> Quote!\n>\n> $$\n> a\n> + b\n> $$\n>\n> ```mermaid\n> graph LR\n> ```\n',
  ],
  [
    'a moved chart keeps its source, and so do the blocks around it',
    `Intro *one*\n\n${VISUAL}\n\n*  Item\n*  Other\n`,
    (view) => moveTo(view, 1, 2),
    `Intro *one*\n\n*  Item\n*  Other\n\n${VISUAL}\n`,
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
    'characters like a stand-in for a formula, in a text without formulas, stay',
    'Icons \uE000\uE100\uE500 here\n',
    typing('here', '!'),
    'Icons \uE000\uE100\uE500 here!\n',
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
});
