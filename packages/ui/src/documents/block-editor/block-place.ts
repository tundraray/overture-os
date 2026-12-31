import type { EditorView } from '@milkdown/kit/prose/view';

import type { Block } from './block-edits';

/** A code header's middle: the field of a block without a first line of text stands no lower. */
const NO_LINE_CENTRE_PX = 18;

/** Where a block is drawn; null when it is not on the page. */
export function blockRect(view: EditorView, pos: number): DOMRect | null {
  const dom = view.nodeDOM(pos);
  return dom instanceof Element ? dom.getBoundingClientRect() : null;
}

/** The middle of a block's first line. */
export function firstLineCentre(
  view: EditorView,
  { pos, node }: Block,
): number | null {
  const rect = blockRect(view, pos);
  if (rect === null) return null;

  let first = node;
  let place = pos + 1;

  while (!first.isTextblock && first.firstChild !== null) {
    first = first.firstChild;
    place += 1;
  }

  if (!first.isTextblock || first.type.spec.code) {
    return rect.top + Math.min(rect.height / 2, NO_LINE_CENTRE_PX);
  }

  const line = view.coordsAtPos(place);
  return (line.top + line.bottom) / 2;
}

/** The block of the document at the height of the pointer, beside the text too; null between two blocks. */
export function blockUnder(
  view: EditorView,
  x: number,
  y: number,
): number | null {
  const text = view.dom.getBoundingClientRect();

  let dom = document.elementFromPoint(
    Math.min(Math.max(x, text.left + 1), text.right - 1),
    y,
  );

  if (dom === null || dom === view.dom || !view.dom.contains(dom)) return null;

  while (dom.parentElement !== null && dom.parentElement !== view.dom) {
    dom = dom.parentElement;
  }

  const pos = view.posAtDOM(
    view.dom,
    Array.prototype.indexOf.call(view.dom.childNodes, dom),
  );

  return view.state.doc.resolve(pos).nodeAfter === null ? null : pos;
}

/** The height of the line between two neighbouring blocks; a missing one is past an end. */
function lineBetween(
  above: DOMRect | null,
  below: DOMRect | null,
): number | undefined {
  if (above === null) return below?.top;

  return below === null ? above.bottom : (above.bottom + below.top) / 2;
}

/** The gap between a block's neighbours nearest to the pointer: `index` blocks stand above it, and its line is at `y`. */
export function gapAt(
  view: EditorView,
  pos: number,
  y: number,
): { index: number; y: number } | null {
  const $pos = view.state.doc.resolve(pos);

  const rectOf = (index: number): DOMRect | null =>
    blockRect(view, $pos.posAtIndex(index));

  let low = 0;
  let high = $pos.parent.childCount;

  while (low < high) {
    const middle = (low + high) >> 1;
    const rect = rectOf(middle);
    if (rect === null) return null;
    if (y < rect.top + rect.height / 2) high = middle;
    else low = middle + 1;
  }

  const above = low === 0 ? null : rectOf(low - 1);
  const below = low === $pos.parent.childCount ? null : rectOf(low);

  const line = lineBetween(above, below);

  return line === undefined ? null : { index: low, y: line };
}
