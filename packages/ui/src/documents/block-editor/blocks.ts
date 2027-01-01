import { editorViewCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { sinkListItem } from '@milkdown/kit/prose/schema-list';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@milkdown/kit/prose/state';
import {
  Decoration,
  DecorationSet,
  type EditorView,
} from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { createStore, type StoreApi } from 'zustand/vanilla';

import {
  chooseBlock,
  chosenBlock,
  currentBlock,
  moveBlock,
  placeOf,
  removeBlock,
  turnInto,
  verbatimBeside,
  type Block,
} from './block-edits';
import {
  blockKind,
  TABLE_EDITS,
  type BlockKind,
  type TableEdit,
  type TextKind,
} from './block-kinds';
import { canEditTable, cellAt, editTable } from './table-edits';
import type { TextMenus } from './text-menus';

/** The block a menu was opened at and what the menu can do with it. */
export type BlockMenuState = {
  pos: number;
  kind: BlockKind;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** The edits at the cell where the caret was; none without such a cell. */
  tableEdits: readonly TableEdit[];
};

type BlocksState = {
  /** The block with the field beside it: under the pointer, otherwise with the caret. */
  block: { pos: number; kind: BlockKind } | null;
  /** The last opened menu; a closed one is still drawn while it fades. */
  menu: BlockMenuState | null;
  menuOpen: boolean;
};

/** What happened to a block, for a screen reader. */
export type BlockChange =
  | { type: 'moved'; kind: BlockKind; at: number; total: number }
  | { type: 'deleted' };

/** The blocks of one editor: which one has the field, and what is done to it. */
export type Blocks = {
  state: StoreApi<BlocksState>;
  /** The pointer is over the block at `pos`, or over none. */
  point: (pos: number | null) => void;
  openMenu: () => void;
  closeMenu: () => void;
  move: (by: -1 | 1) => void;
  /** Draws the block as taken; null puts it down. */
  drag: (pos: number | null) => void;
  /** Where the taken block is now; null when none is, or a change of the document took it away. */
  dragged: () => number | null;
  /** Puts the block at `pos` into the gap with `index` of its neighbours above. */
  drop: (pos: number, index: number) => void;
  remove: () => void;
  turnInto: (kind: TextKind) => void;
  editTable: (edit: TableEdit) => void;
  /** Adds a row under the last one or a column after the last one. */
  growTable: (edit: 'rowBelow' | 'columnRight') => void;
};

type Tracked = {
  /** The last place of the caret in a text: a chosen block hides it. */
  caret: number;
  dragged: number | null;
};

const tracked = new PluginKey<Tracked>('BLOCKS');

/** The place of a block after a change; null when the change took the block away. */
function placeAfter(tr: Transaction, pos: number): number | null {
  const place = tr.mapping.mapResult(pos);
  return place.deletedAfter ? null : place.pos;
}

const trackedOf = (state: EditorState): Tracked => {
  const now = tracked.getState(state);
  if (now === undefined) throw new Error('the blocks plugin is not running');

  return now;
};

/** Where the dragged block stands after the change. */
const draggedAfter = (
  tr: Transaction,
  dragged: number | null,
): number | null => (dragged === null ? null : placeAfter(tr, dragged));

/** Puts the caret back into the chosen block, or into the text nearest to a block without one. */
function toText(state: EditorState, { pos, node }: Block): Transaction | null {
  const { doc, tr } = state;
  const { caret } = trackedOf(state);
  const end = pos + node.nodeSize;

  const found =
    caret > pos && caret < end
      ? TextSelection.near(doc.resolve(caret))
      : (Selection.findFrom(
          doc.resolve(node.isAtom ? end : pos + 1),
          1,
          true,
        ) ?? Selection.findFrom(doc.resolve(pos), -1, true));

  return found === null ? null : tr.setSelection(found).scrollIntoView();
}

/** The blocks of one editor and the plugin that takes their keys; `onChange` hears what moved and went. */
export function createBlocks(onChange: (change: BlockChange) => void) {
  const store = createStore<BlocksState>()(() => ({
    block: null,
    menu: null,
    menuOpen: false,
  }));

  let pointed: number | null = null;

  /** The field stands at the block under the pointer unless the block with the caret is inside it. */
  const fieldBlock = (view: EditorView): Block | null => {
    const { state } = view;
    const current = view.hasFocus() ? currentBlock(state) : null;
    const under = pointed === null ? null : state.doc.nodeAt(pointed);
    if (pointed === null || under === null) return current;

    return current !== null &&
      current.pos > pointed &&
      current.pos < pointed + under.nodeSize
      ? current
      : { pos: pointed, node: under };
  };

  const refresh = (view: EditorView): void => {
    const shown = store.getState();
    if (shown.menuOpen) return;

    const found = fieldBlock(view);

    const block =
      found === null ? null : { pos: found.pos, kind: blockKind(found.node) };

    if (block?.pos !== shown.block?.pos || block?.kind !== shown.block?.kind) {
      store.setState({ block });
    }
  };

  const point = (view: EditorView, pos: number | null): void => {
    pointed = pos;
    refresh(view);
  };

  const openMenu = (view: EditorView, { pos, node }: Block): void => {
    const { state } = view;
    const { index, total } = placeOf(state.doc, pos);
    const kind = blockKind(node);

    const cell =
      kind === 'table'
        ? cellAt(state.doc, { pos, node }, trackedOf(state).caret)
        : null;

    view.dispatch(chooseBlock(state.tr, pos));

    store.setState({
      block: { pos, kind },
      menuOpen: true,
      menu: {
        pos,
        kind,
        canMoveUp: index > 0,
        canMoveDown: index < total - 1,
        tableEdits:
          cell === null
            ? []
            : TABLE_EDITS.filter((edit) =>
                canEditTable({ pos, node }, cell, edit),
              ),
      },
    });
  };

  const move = (view: EditorView, block: Block, to: number): void => {
    const tr = moveBlock(view.state, block, to);
    if (tr === null) return;

    const { total } = placeOf(view.state.doc, block.pos);
    view.dispatch(tr);
    onChange({ type: 'moved', kind: blockKind(block.node), at: to + 1, total });
  };

  const moveBy = (view: EditorView, block: Block, by: number): void =>
    move(view, block, placeOf(view.state.doc, block.pos).index + by);

  const remove = (view: EditorView, block: Block): void => {
    view.dispatch(removeBlock(view.state, block));
    onChange({ type: 'deleted' });
  };

  /** The keys of a chosen block; whether the key was one. */
  const chosenKey = (
    view: EditorView,
    { key }: KeyboardEvent,
    block: Block,
  ): boolean => {
    const { state } = view;

    switch (key) {
      case 'ArrowUp':
      case 'ArrowDown': {
        const { nodeBefore } = state.doc.resolve(block.pos);

        const next =
          key === 'ArrowUp'
            ? block.pos - (nodeBefore?.nodeSize ?? 0)
            : block.pos + block.node.nodeSize;

        if (next !== block.pos && state.doc.resolve(next).nodeAfter !== null) {
          view.dispatch(chooseBlock(state.tr, next).scrollIntoView());
        }

        return true;
      }
      case 'Enter':
        openMenu(view, block);
        return true;
      case 'Delete':
      case 'Backspace':
        remove(view, block);
        return true;
      default:
        return false;
    }
  };

  /** The keys of blocks; whether the key was one. */
  const blockKey = (view: EditorView, event: KeyboardEvent): boolean => {
    const { state } = view;
    const { key } = event;
    const command = event.ctrlKey || event.metaKey;
    const chosen = chosenBlock(state);
    if (key === 'Escape') {
      const tr =
        chosen === null
          ? chooseBlock(state.tr, currentBlock(state).pos).scrollIntoView()
          : toText(state, chosen);

      if (tr !== null) view.dispatch(tr);

      return true;
    }
    if (event.altKey) {
      const by = { ArrowUp: -1, ArrowDown: 1 }[key];
      if (by === undefined || !event.shiftKey || command) return false;

      moveBy(view, currentBlock(state), by);
      return true;
    }
    if (chosen !== null) return !command && chosenKey(view, event, chosen);
    if (key === 'Backspace' || key === 'Delete') {
      const beside = verbatimBeside(state, key === 'Backspace' ? -1 : 1);
      if (beside === null) return false;

      view.dispatch(chooseBlock(state.tr, beside).scrollIntoView());
      return true;
    }
    if (key !== 'Tab' || command || event.shiftKey) return false;

    // An item that cannot go deeper keeps the caret: Esc and then Tab leave the text.
    const { $head } = state.selection;

    for (let depth = $head.depth; depth > 0; depth -= 1) {
      const { type } = $head.node(depth);
      if (type.name === 'table') return false;
      if (type.name === 'list_item') {
        sinkListItem(type)(state, view.dispatch);
        return true;
      }
    }

    return false;
  };

  const plugin = $prose(
    () =>
      new Plugin<Tracked>({
        key: tracked,
        state: {
          init: () => ({ caret: 0, dragged: null }),
          apply: (tr, { caret, dragged }) => {
            const taken: number | null | undefined = tr.getMeta(tracked);
            return {
              caret:
                tr.selection instanceof NodeSelection
                  ? tr.mapping.map(caret)
                  : tr.selection.head,
              dragged: taken === undefined ? draggedAfter(tr, dragged) : taken,
            };
          },
        },
        view: () => ({
          update: (view, previous) => {
            if (view.state.doc !== previous.doc) {
              pointed = null;

              if (store.getState().menuOpen) {
                store.setState({ menuOpen: false });
              }
            }

            refresh(view);
          },
        }),
        props: {
          handleKeyDown: (view, event) => {
            if (event.isComposing || !blockKey(view, event)) return false;

            // Esc would close the panel's shelf too.
            event.stopPropagation();
            return true;
          },
          // A chosen block is changed by its menu and keys only, never by a character.
          handleTextInput: (view) => chosenBlock(view.state) !== null,
          handleDOMEvents: {
            // Tab leads from a chosen block on along the page: no list or table takes it.
            keydown: (view, { key }) => {
              if (pointed !== null) point(view, null);

              return key === 'Tab' && chosenBlock(view.state) !== null;
            },
            // The handle moves a block; the browser's own drag of a chosen one is off.
            dragstart: (view, event) => {
              if (chosenBlock(view.state) === null) return false;

              event.preventDefault();
              return true;
            },
            focus: (view) => refresh(view),
            blur: (view) => refresh(view),
          },
          decorations: (state) => {
            const { dragged } = trackedOf(state);
            const node = dragged === null ? null : state.doc.nodeAt(dragged);
            return dragged === null || node === null
              ? null
              : DecorationSet.create(state.doc, [
                  Decoration.node(dragged, dragged + node.nodeSize, {
                    class: 'opacity-50',
                  }),
                ]);
          },
        },
      }),
  );

  const actions = (ctx: Ctx): Blocks => {
    const view = ctx.get(editorViewCtx);

    const blockAt = (pos: number): Block => {
      const node = view.state.doc.nodeAt(pos);
      if (node === null) throw new Error('no block stands there');

      return { pos, node };
    };

    const shownBlock = (): Block => {
      const { block } = store.getState();
      if (block === null) throw new Error('no block has the field');

      return blockAt(block.pos);
    };

    return {
      state: store,
      point: (pos) => point(view, pos),
      openMenu: () => openMenu(view, shownBlock()),
      closeMenu: () => {
        store.setState({ menuOpen: false });
        view.focus();
        refresh(view);
      },
      move: (by) => moveBy(view, shownBlock(), by),
      drag: (pos) => view.dispatch(view.state.tr.setMeta(tracked, pos)),
      dragged: () => trackedOf(view.state).dragged,
      drop: (pos, index) => {
        const from = placeOf(view.state.doc, pos).index;
        move(view, blockAt(pos), index > from ? index - 1 : index);
        view.focus();
      },
      remove: () => remove(view, shownBlock()),
      turnInto: (kind) => {
        const { state } = view;
        const block = shownBlock();
        if (blockKind(block.node) !== kind) {
          view.dispatch(turnInto(state, block, kind));
        }
      },
      editTable: (edit) => {
        const { state } = view;
        const table = shownBlock();
        const cell = cellAt(state.doc, table, trackedOf(state).caret);
        if (cell !== null) view.dispatch(editTable(state, table, cell, edit));
      },
      growTable: (edit) => {
        const table = shownBlock();

        const cell = {
          row: edit === 'rowBelow' ? table.node.childCount - 1 : 0,
          column: edit === 'rowBelow' ? 0 : table.node.child(0).childCount - 1,
        };

        view.dispatch(editTable(view.state, table, cell, edit));
        view.focus();
      },
    };
  };

  return { plugin, actions };
}

/** Opens the insert menu at the block that has the field; nothing without one. */
export function insertAtBlock(blocks: Blocks, menus: TextMenus): void {
  const { block } = blocks.state.getState();
  if (block !== null) menus.openInsert(block.pos);
}
