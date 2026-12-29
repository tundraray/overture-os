import type { Node } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import type { BlockEditor } from '../documents/block-editor/block-editor';

/** A live editor of the text, off the page. */
export const openEditor = async (
  markdown: string,
  onPictureLeftOut: () => void = () => {},
): Promise<BlockEditor> => {
  const { createBlockEditor } =
    await import('../documents/block-editor/block-editor');
  return createBlockEditor({
    logger: console,
    markdown,
    texts: {
      label: 'Text',
      description: 'Keys',
      hint: 'Write',
      commented: 'Commented',
    },
    editable: true,
    onPictureLeftOut,
    onBlockChange: () => {},
  });
};

type Found = { node: Node; pos: number };

/** The first node of the document that satisfies `wanted`. */
function findNode(
  { state: { doc } }: EditorView,
  wanted: (node: Node) => boolean,
): Found {
  let found: Found | null = null;
  doc.descendants((node, pos) => {
    if (found === null && wanted(node)) found = { node, pos };
    return found === null;
  });
  if (found === null) throw new Error('no such node in the document');
  return found;
}

/** Types `typed` right after the first `text`, with the caret there. */
export function typeAfter(view: EditorView, text: string, typed: string): void {
  const { node, pos } = findNode(
    view,
    (one) => one.text?.includes(text) === true,
  );
  const at = pos + (node.text?.indexOf(text) ?? 0) + text.length;
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, at)),
  );
  view.dispatch(view.state.tr.insertText(typed));
}

const blockWith =
  (type: string, text: string) =>
  (node: Node): boolean =>
    node.type.name === type && node.textContent.includes(text);

/** Puts a copy of the first `type` node with `text`, reading `copy`, after it. */
export function addCopyAfter(
  view: EditorView,
  type: string,
  text: string,
  copy: string,
): void {
  const { node, pos } = findNode(view, blockWith(type, text));
  const paragraph = view.state.schema.nodes.paragraph.create(
    null,
    view.state.schema.text(copy),
  );
  const added =
    node.firstChild?.type === paragraph.type
      ? node.type.create(node.attrs, paragraph)
      : node.type.create(
          node.attrs,
          node.children.map((cell) => cell.type.create(cell.attrs, paragraph)),
        );
  view.dispatch(view.state.tr.insert(pos + node.nodeSize, added));
}

export function removeNode(view: EditorView, type: string, text: string): void {
  const { node, pos } = findNode(view, blockWith(type, text));
  view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize));
}

/** Moves the node at `pos` above its previous sibling. */
export function moveUpAt(view: EditorView, pos: number): void {
  const { nodeBefore, nodeAfter } = view.state.doc.resolve(pos);
  if (nodeBefore === null || nodeAfter === null)
    throw new Error('nothing to swap');
  view.dispatch(
    view.state.tr
      .delete(pos, pos + nodeAfter.nodeSize)
      .insert(pos - nodeBefore.nodeSize, nodeAfter),
  );
}

/** Moves the first `type` node with `text` above its previous sibling. */
export function moveUp(view: EditorView, type: string, text: string): void {
  moveUpAt(view, findNode(view, blockWith(type, text)).pos);
}
