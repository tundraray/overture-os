import preview from '#.storybook/preview';

import type { BlockEditor } from '@ui/documents/block-editor';
import {
  documentHandler,
  ownerDocument,
  sharedDocument,
} from '../testing/documents';
import { find } from '../testing/play';

import { DocumentStory, pressKey, RICH_TEXT, selectPhrase } from './harness';

const selected = (editor: BlockEditor) => selectPhrase(editor, 'did not drain');

const insertMenu = (editor: BlockEditor) => editor.menus.openInsert(0);

const nothingFound = async (editor: BlockEditor) => {
  editor.menus.openInsert(0);
  await find('[role="listbox"]');
  editor.view.dispatch(editor.view.state.tr.insertText('zzz'));
};

/** Esc chooses the block with the caret, Enter opens its menu. */
const blockMenu = async (editor: BlockEditor, phrase: string) => {
  await selectPhrase(editor, phrase);
  pressKey(editor.view.dom, 'Escape');
  pressKey(editor.view.dom, 'Enter');
};

const chosenBlock = async (editor: BlockEditor) => {
  await selectPhrase(editor, 'At 14:00');
  pressKey(editor.view.dom, 'Escape');
};

const linkCard = async (editor: BlockEditor) => {
  await selectPhrase(editor, 'runbook');
  editor.menus.openLink();
};

const meta = preview.meta({
  title: 'Blocks/Documents/Block editor',
  component: DocumentStory,
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component: [
          'The text of a notepad document, edited in the look it is read in: a click puts the caret, typing changes the text, and no markup signs are shown. There is no edit mode: whoever may change the document can always type, and only “Save” saves. The same component stands in the tab of the side panel and on the page of the document.',
          '',
          '**When not.** An instruction field with a preview shows the markup and makes a table impossible to edit by hand. Selection actions of the feed carry text into the message field; here the buttons change the text itself and show what is on.',
          '',
          '**Blocks.** Paragraph, heading, list, table, quote, code, divider. A visual block (chart, report, diagram, formula) and markup the editor cannot format are moved and deleted only whole and are saved character for character; a chart still sorts and shows its tooltips. Saving changes only what the person changed. A typed markup sign stays a plain sign. Pictures are not pasted, and a notice says so.',
          '',
          '**Variants.** Editing; commenting (the text does not change, the selection toolbar holds only “Comment”, no save row and no block field); reading (the text alone).',
          '',
          '**Links.** A click in a link puts the caret and opens its card (address, “Open”, “Edit”, “Remove”); Ctrl/⌘+click opens the address at once, and so does a plain click where the text cannot be edited. Esc cancels a drag of a block; under reduced motion the save row and the menus appear at once. The other shortcuts of the shell keep working while the caret is in the text.',
          '',
          '**Under a finger** there is no block field and no selection toolbar: while the caret is in the text, a row of tools that scrolls sideways stands at the bottom, with the insert menu, the block menu, undo, redo, the formats and “Comment”. A press on it keeps the on-screen keyboard open.',
          '',
          '**Names.** A block is named in words a person knows without training: “Table”, “Task list”.',
          '',
          '**Keyboard.** Editing is a multiline field named “Document text” with a description of its keys. Ctrl/⌘+B bold, Ctrl/⌘+I italic, Ctrl/⌘+Z and Ctrl/⌘+Shift+Z undo and redo, Ctrl/⌘+S saves; while the caret is in the text Ctrl/⌘+B does not fold the sidebar. Alt+F10 moves to the selection toolbar, ←/→ walk it, Esc returns to the selection. “/” at the start of a line or after a space opens the insert menu: focus stays in the text, typed letters filter the list, ↑/↓ pick, Enter inserts, Esc closes and leaves the “/”.',
          'Esc chooses the block with the caret: ↑/↓ the next block, Enter its menu, Delete removes it, Esc again returns to the text, Tab goes on down the page. Alt+Shift+↑/↓ moves a block. Backspace beside a visual block first chooses it, the second press removes it. Tab leaves the text, except in a table, where it goes to the next cell (from the last one out), and in a list item, which it indents (Shift+Tab back): Esc and then Tab leave the text from any block. The buttons of the block field are not stops of Tab: the menu of a chosen block does the same.',
          'Without the right to edit, Tab leads to the text, ↑/↓ choose a block and Enter comments on the whole of it.',
          '',
          '**Screen reader.** The toolbar is a `toolbar` with `aria-pressed` formats, the insert menu a `listbox` whose picked row is read. A visual block is a group named by its title and kind. A moved block says its new place, “{kind}, {n} of {N}”; a move, a removal and the save row are announced politely, errors and choices as alerts.',
        ].join('\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument()));
  },
});

export const Editing = meta.story();

export const VisualBlocks = meta.story({
  tags: ['!autodocs'],
  args: { wide: true },
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument({ text: RICH_TEXT })));
  },
});

export const EmptyDocument = meta.story({
  tags: ['!autodocs'],
  args: { act: (editor) => editor.view.focus() },
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument({ text: '' })));
  },
});

export const SelectionToolbar = meta.story({ args: { act: selected } });

export const InsertMenu = meta.story({ args: { act: insertMenu } });

export const InsertMenuNothingFound = meta.story({
  args: { act: nothingFound },
});

export const ChosenBlock = meta.story({ args: { act: chosenBlock } });

export const BlockMenu = meta.story({
  args: { act: (editor) => blockMenu(editor, 'At 14:00') },
});

export const TableMenu = meta.story({
  args: { act: (editor) => blockMenu(editor, 'Longest wait') },
});

export const LinkCard = meta.story({ args: { act: linkCard } });

export const CommentOnly = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(sharedDocument('comment')));
  },
});

export const Reading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(sharedDocument('view')));
  },
});

export const PhoneWidth = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
