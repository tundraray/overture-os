import type { Ctx } from '@milkdown/kit/ctx';
import {
  blockquoteSchema,
  bulletListSchema,
  codeBlockSchema,
  headingSchema,
  hrSchema,
  listItemSchema,
  orderedListSchema,
  paragraphSchema,
} from '@milkdown/kit/preset/commonmark';
import { createTable } from '@milkdown/kit/preset/gfm';
import type { Node, NodeType } from '@milkdown/kit/prose/model';
import {
  Selection,
  TextSelection,
  type Transaction,
} from '@milkdown/kit/prose/state';

/** What the insert menu puts into a document. */
export type InsertKind =
  | 'heading'
  | 'bulletList'
  | 'numberedList'
  | 'taskList'
  | 'table'
  | 'quote'
  | 'code'
  | 'divider';

/** An empty block of the kind: a table is 3 × 3 with a header, a heading is of level 2. */
function newBlock(ctx: Ctx, kind: InsertKind): Node {
  const paragraph = paragraphSchema.type(ctx).create();

  const list = (type: NodeType, item: Record<string, unknown>): Node =>
    type.create(
      null,
      listItemSchema.type(ctx).create({ spread: false, ...item }, paragraph),
    );

  switch (kind) {
    case 'heading':
      return headingSchema.type(ctx).create({ level: 2 });
    case 'bulletList':
      return list(bulletListSchema.type(ctx), {});
    case 'numberedList':
      return list(orderedListSchema.type(ctx), {
        label: '1.',
        listType: 'ordered',
      });
    case 'taskList':
      return list(bulletListSchema.type(ctx), { checked: false });
    case 'table':
      return createTable(ctx, 3, 3);
    case 'quote':
      return blockquoteSchema.type(ctx).create(null, paragraph);
    case 'code':
      return codeBlockSchema.type(ctx).create();
    case 'divider':
      return hrSchema.type(ctx).create();
  }
}

/**
 * Puts a new block at the caret: in place of an empty paragraph, otherwise below the nearest block that may have it
 * for a neighbour. The caret goes into the block, or after a divider.
 */
export function insertBlock(
  ctx: Ctx,
  tr: Transaction,
  kind: InsertKind,
): Transaction {
  const block = newBlock(ctx, kind);
  const paragraph = paragraphSchema.type(ctx);
  const { $from } = tr.selection;
  const parent = $from.node(-1);
  const index = $from.index(-1);
  let at: number;
  if (
    $from.parent.type === paragraph &&
    $from.parent.content.size === 0 &&
    parent.canReplaceWith(index, index + 1, block.type)
  ) {
    at = $from.before();
    tr.replaceWith(at, $from.after(), block);
  } else {
    let { depth } = $from;

    const fitsBelow = (): boolean => {
      const below = $from.indexAfter(depth - 1);
      return $from.node(depth - 1).canReplaceWith(below, below, block.type);
    };

    while (depth > 1 && !fitsBelow()) depth -= 1;
    at = $from.after(depth);
    tr.insert(at, block);
  }

  const after = at + block.nodeSize;
  if (kind === 'divider' && tr.doc.resolve(after).nodeAfter === null) {
    tr.insert(after, paragraph.create());
  }

  return tr
    .setSelection(
      Selection.near(tr.doc.resolve(kind === 'divider' ? after : at + 1)),
    )
    .scrollIntoView();
}

/** Puts the caret into the block at `pos` when it is an empty paragraph, otherwise into a new one below it. */
export function emptyParagraphAt(
  ctx: Ctx,
  tr: Transaction,
  pos: number,
): Transaction {
  const paragraph = paragraphSchema.type(ctx);
  const block = tr.doc.nodeAt(pos);
  if (block === null) throw new Error('no block stands there');
  if (block.type === paragraph && block.content.size === 0) {
    return tr.setSelection(TextSelection.create(tr.doc, pos + 1));
  }

  const below = pos + block.nodeSize;
  tr.insert(below, paragraph.create());
  return tr.setSelection(TextSelection.create(tr.doc, below + 1));
}
