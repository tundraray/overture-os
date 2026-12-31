import { closeHistory } from '@milkdown/kit/prose/history';
import { Fragment, type Node } from '@milkdown/kit/prose/model';
import {
  NodeSelection,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@milkdown/kit/prose/state';

import type { TextKind } from './block-kinds';
import { turnedInto } from './turn-into';

/** A block of the document and the place before it. */
export type Block = { pos: number; node: Node };

/** The block chosen as a whole; null while the caret is in a text. */
export function chosenBlock({ selection }: EditorState): Block | null {
  return selection instanceof NodeSelection &&
    selection.node.type.isInGroup('block')
    ? { pos: selection.from, node: selection.node }
    : null;
}

/** The chosen block, otherwise the one with the caret: a table at any depth, or a block of the document itself. */
export function currentBlock(state: EditorState): Block {
  const chosen = chosenBlock(state);
  if (chosen !== null) return chosen;

  const { $head } = state.selection;

  for (let depth = $head.depth; depth > 0; depth -= 1) {
    if (depth === 1 || $head.node(depth).type.name === 'table') {
      return { pos: $head.before(depth), node: $head.node(depth) };
    }
  }

  // The whole document is selected.
  const last = state.doc.child(state.doc.childCount - 1);
  return { pos: state.doc.content.size - last.nodeSize, node: last };
}

/** Which of its neighbours a block is, from zero, and how many there are. */
export function placeOf(
  doc: Node,
  pos: number,
): { index: number; total: number } {
  const $pos = doc.resolve(pos);
  return { index: $pos.index(), total: $pos.parent.childCount };
}

export const chooseBlock = (tr: Transaction, pos: number): Transaction =>
  tr.setSelection(NodeSelection.create(tr.doc, pos));

/**
 * Puts a block at another place among its neighbours as one undo step. The caret goes along with its text; a block
 * without the caret is chosen. Null when it would stay where it is or cannot stand there.
 */
export function moveBlock(
  state: EditorState,
  { pos, node }: Block,
  to: number,
): Transaction | null {
  const $pos = state.doc.resolve(pos);
  const from = $pos.index();
  const { parent } = $pos;
  if (to === from || to < 0 || to >= parent.childCount) return null;

  const order = parent.children.toSpliced(from, 1).toSpliced(to, 0, node);
  if (!parent.type.validContent(Fragment.from(order))) return null;

  const tr = closeHistory(state.tr).delete(pos, pos + node.nodeSize);
  const at = tr.doc.resolve($pos.start()).posAtIndex(to);
  tr.insert(at, node);
  const { selection } = state;

  const inside = (place: number): boolean =>
    place > pos && place < pos + node.nodeSize;

  if (
    selection instanceof TextSelection &&
    inside(selection.anchor) &&
    inside(selection.head)
  ) {
    tr.setSelection(
      TextSelection.create(
        tr.doc,
        selection.anchor - pos + at,
        selection.head - pos + at,
      ),
    );
  } else {
    chooseBlock(tr, at);
  }

  return tr.scrollIntoView();
}

/** Takes a block away; an only block leaves an empty paragraph. The caret goes to the text nearby. */
export function removeBlock(
  state: EditorState,
  { pos, node }: Block,
): Transaction {
  const $pos = state.doc.resolve(pos);
  const end = pos + node.nodeSize;
  const tr = closeHistory(state.tr);
  if ($pos.parent.childCount === 1) {
    tr.replaceWith(pos, end, state.schema.nodes.paragraph.create());
  } else {
    tr.delete(pos, end);
  }

  return tr.setSelection(Selection.near(tr.doc.resolve(pos))).scrollIntoView();
}

/** Makes a text block one of another kind, with the caret at its end. */
export function turnInto(
  state: EditorState,
  { pos, node }: Block,
  kind: TextKind,
): Transaction {
  const blocks = turnedInto(node, kind);
  const size = blocks.reduce((sum, block) => sum + block.nodeSize, 0);

  const tr = closeHistory(state.tr).replaceWith(
    pos,
    pos + node.nodeSize,
    blocks,
  );

  return tr
    .setSelection(Selection.near(tr.doc.resolve(pos + size - 1), -1))
    .scrollIntoView();
}

/**
 * The block the editor does not edit inside right before (-1) or after (1) the caret, which stands at that edge of its
 * paragraph.
 */
export function verbatimBeside(
  { selection }: EditorState,
  direction: -1 | 1,
): number | null {
  if (!(selection instanceof TextSelection) || !selection.empty) return null;

  const { $head } = selection;
  const edge = direction === -1 ? 0 : $head.parent.content.size;
  if ($head.parentOffset !== edge) return null;

  const $edge = $head.doc.resolve(
    direction === -1 ? $head.before() : $head.after(),
  );

  const beside = direction === -1 ? $edge.nodeBefore : $edge.nodeAfter;
  if (beside?.type.name !== 'verbatim') return null;

  return direction === -1 ? $edge.pos - beside.nodeSize : $edge.pos;
}
