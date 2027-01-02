'use client';

import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Scrolls a list to its end, again for every `view` of it, and keeps one that stands at the end there when its `count`
 * of rows grows; a list scrolled up stays in place. A row that grows after it is drawn, such as a chart, is followed
 * too, until the user presses in the list: a text he unfolds opens where it is.
 */
export function useKeepAtEnd(
  ref: RefObject<HTMLElement | null>,
  view: string,
  count: number,
): void {
  const atEnd = useRef(true);

  useLayoutEffect(() => {
    atEnd.current = true;
  }, [view]);

  useLayoutEffect(() => {
    const list = ref.current;
    if (list === null) return;

    const follow = (): void => {
      if (atEnd.current) list.scrollTop = list.scrollHeight;
    };

    const measure = (): void => {
      atEnd.current =
        list.scrollTop + list.clientHeight >= list.scrollHeight - 2;
    };

    let pressed = false;

    const onPress = (): void => {
      pressed = true;
    };

    follow();
    const observer = new ResizeObserver(() => (pressed ? measure() : follow()));
    for (const row of Array.from(list.children)) observer.observe(row);
    list.addEventListener('scroll', measure, { passive: true });
    list.addEventListener('pointerdown', onPress);
    list.addEventListener('keydown', onPress);

    return () => {
      observer.disconnect();
      list.removeEventListener('scroll', measure);
      list.removeEventListener('pointerdown', onPress);
      list.removeEventListener('keydown', onPress);
    };
  }, [ref, view, count]);
}
