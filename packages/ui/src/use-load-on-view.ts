'use client';

import { useEffect, useEffectEvent, useRef, type RefObject } from 'react';

/** In a scroller the next page starts this far before the element scrolls into view. */
const AUTO_LOAD_ROOT_MARGIN = '0px 0px 200px 0px';

/**
 * Calls `load` each time the element with the returned ref comes into view: nears the edge of its container
 * `scroller` (a selector), or, without one, is seen in the window.
 */
export function useLoadOnView<T extends Element>(
  load: () => void,
  scroller?: string,
): RefObject<T | null> {
  const ref = useRef<T>(null);
  const loadOnView = useEffectEvent(load);

  useEffect(() => {
    const element = ref.current;
    if (element === null) return;

    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) loadOnView();
      },
      scroller === undefined
        ? undefined
        : {
            root: element.closest(scroller),
            rootMargin: AUTO_LOAD_ROOT_MARGIN,
          },
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, [scroller]);

  return ref;
}
