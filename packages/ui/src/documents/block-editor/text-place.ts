import type { EditorView } from '@milkdown/kit/prose/view';

/** The part of the page the text scrolls in. */
export function scrollerOf(element: HTMLElement): HTMLElement {
  const parent = element.parentElement;
  if (parent === null) return element;

  return /auto|scroll/.test(getComputedStyle(parent).overflowY)
    ? parent
    : scrollerOf(parent);
}

/** Where a range of the text stands now, for a layer beside it; of a range taller than the screen, its visible part. */
export function textPlace(view: EditorView, from: number, to: number) {
  return {
    contextElement: view.dom,
    getBoundingClientRect: (): DOMRect => {
      // An empty range in an empty paragraph has no box of its own.
      if (from === to) {
        const { left, top, bottom } = view.coordsAtPos(from);
        return new DOMRect(left, top, 0, bottom - top);
      }

      const range = document.createRange();
      const start = view.domAtPos(from, 1);
      const end = view.domAtPos(to, -1);
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      const text = range.getBoundingClientRect();
      const seen = scrollerOf(view.dom).getBoundingClientRect();
      if (text.bottom <= seen.top || text.top >= seen.bottom) return text;

      const top = Math.max(text.top, seen.top);
      const bottom = Math.min(text.bottom, seen.bottom);
      return new DOMRect(text.left, top, text.width, bottom - top);
    },
  };
}
