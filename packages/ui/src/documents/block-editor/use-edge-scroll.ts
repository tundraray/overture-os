'use client';

import { useEffect, useRef } from 'react';

/** The strip at either edge of the area where a dragged pointer scrolls it, and the scroll per frame. */
const EDGE_PX = 48;
const EDGE_SCROLL_PX = 12;

/**
 * Scrolls an area along one axis while a dragged pointer stands at its edge: `follow` takes the pointer's place on that
 * axis at every move, `stop` ends the drag.
 */
export function useEdgeScroll(
  axis: 'x' | 'y',
  areaOf: () => HTMLElement | null,
): { follow: (place: number) => void; stop: () => void } {
  const pointer = useRef<number | null>(null);
  const frame = useRef<number | null>(null);

  const stop = (): void => {
    pointer.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);

    frame.current = null;
  };

  useEffect(() => stop, []);

  const scroll = (): void => {
    const area = areaOf();
    const place = pointer.current;
    if (area === null || place === null) {
      frame.current = null;
      return;
    }

    const rect = area.getBoundingClientRect();

    const [start, end] =
      axis === 'x' ? [rect.left, rect.right] : [rect.top, rect.bottom];

    const by =
      place < start + EDGE_PX
        ? -EDGE_SCROLL_PX
        : place > end - EDGE_PX
          ? EDGE_SCROLL_PX
          : 0;

    if (by !== 0) {
      area.scrollBy(
        axis === 'x'
          ? { left: by, behavior: 'instant' }
          : { top: by, behavior: 'instant' },
      );
    }

    frame.current = requestAnimationFrame(scroll);
  };

  return {
    follow: (place) => {
      pointer.current = place;
      frame.current ??= requestAnimationFrame(scroll);
    },
    stop,
  };
}
