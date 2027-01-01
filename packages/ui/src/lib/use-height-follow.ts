'use client';

import { useLayoutEffect, useRef, type RefObject } from 'react';

import { prefersReducedMotion } from './motion';

/**
 * When `key` changes, the element's height goes from what it was at the last render to `target`: the height of its
 * content, or a fixed one it then keeps. The element's class holds the transition; under reduced motion the height
 * changes at once.
 */
export function useHeightFollow(
  ref: RefObject<HTMLElement | null>,
  key: unknown,
  target: number | 'content',
): void {
  const last = useRef<number | null>(null);

  useLayoutEffect(() => {
    const box = ref.current;
    const from = last.current;
    if (box === null || from === null || prefersReducedMotion()) return;

    const to = target === 'content' ? box.offsetHeight : target;
    if (to === from) return;

    const settle = (): void => {
      box.style.height = '';
      box.style.overflow = '';
    };

    const onEnd = (event: TransitionEvent): void => {
      if (
        event.target === box &&
        event.propertyName === 'height' &&
        target === 'content'
      ) {
        settle();
      }
    };

    box.style.height = `${from}px`;
    box.style.overflow = 'hidden';
    // The start height is laid out before the transition to the new one begins.
    void box.offsetHeight;
    box.style.height = `${to}px`;
    box.addEventListener('transitionend', onEnd);

    return () => {
      box.removeEventListener('transitionend', onEnd);
      settle();
    };
  }, [ref, key, target]);

  useLayoutEffect(() => {
    last.current = ref.current?.offsetHeight ?? null;
  });
}
