import { closeHistory } from '@milkdown/kit/prose/history';
import type { Node } from '@milkdown/kit/prose/model';
import {
  Selection,
  type EditorState,
  type Transaction,
} from '@milkdown/kit/prose/state';

import type { Block } from './block-edits';
import type { TableEdit } from './block-kinds';

/** A cell by its row, the header being row 0, and its column. */
export type Cell = { row: number; column: number };

/** The cell of the table a place of the document is in. */
export function cellAt(doc: Node, table: Block, place: number): Cell | null {
  const $place = doc.resolve(place);

  for (let depth = $place.depth - 1; depth > 0; depth -= 1) {
    if ($place.before(depth) === table.pos) {
      return { row: $place.index(depth), column: $place.index(depth + 1) };
    }
  }

  return null;
}

/** A Markdown table always has its header, a row under it and a column. */
export function canEditTable(
  { node }: Block,
  { row }: Cell,
  edit: TableEdit,
): boolean {
  switch (edit) {
    case 'rowAbove':
      return row > 0;
    case 'deleteRow':
      return row > 0 && node.childCount > 2;
    case 'deleteColumn':
      return node.child(0).childCount > 1;
    default:
      return true;
  }
}

/** Adds or takes away a row or a column at the cell; the caret goes to the new cell or to the one nearby. */
export function editTable(
  state: EditorState,
  table: Block,
  { row, column }: Cell,
  edit: TableEdit,
): Transaction {
  const tr = closeHistory(state.tr);

  const rowPos = (index: number): number =>
    tr.doc.resolve(table.pos + 1).posAtIndex(index);

  const cellPos = (rowIndex: number, index: number): number => {
    const start = rowPos(rowIndex) + 1;
    const $start = tr.doc.resolve(start);
    return $start.posAtIndex(Math.min(index, $start.parent.childCount));
  };

  const { table_row: rowType, table_cell: cellType } = state.schema.nodes;
  const { paragraph } = state.schema.nodes;
  const target = { row, column };

  if (edit === 'rowAbove' || edit === 'rowBelow') {
    target.row = edit === 'rowAbove' ? row : row + 1;

    const cells = table.node
      .child(0)
      .children.map(({ attrs }) =>
        cellType.create({ alignment: attrs.alignment }, paragraph.create()),
      );

    tr.insert(rowPos(target.row), rowType.create(null, cells));
  } else if (edit === 'deleteRow') {
    tr.delete(rowPos(row), rowPos(row + 1));
    target.row = Math.min(row, table.node.childCount - 2);
  } else {
    if (edit === 'columnRight') target.column += 1;

    for (const [
      index,
      { firstChild, childCount },
    ] of table.node.children.entries()) {
      const at = cellPos(index, target.column);
      if (edit !== 'deleteColumn') {
        tr.insert(
          at,
          (firstChild?.type ?? cellType).create(
            { alignment: null },
            paragraph.create(),
          ),
        );
      } else if (column < childCount) {
        tr.delete(at, cellPos(index, column + 1));
      }
    }

    if (edit === 'deleteColumn') {
      target.column = Math.min(column, table.node.child(0).childCount - 2);
    }
  }

  return tr
    .setSelection(
      Selection.near(tr.doc.resolve(cellPos(target.row, target.column) + 1)),
    )
    .scrollIntoView();
}
