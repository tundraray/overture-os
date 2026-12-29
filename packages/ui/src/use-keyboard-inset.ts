'use client';

import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void): () => void {
  const { visualViewport } = window;
  visualViewport?.addEventListener('resize', onChange);
  visualViewport?.addEventListener('scroll', onChange);
  return () => {
    visualViewport?.removeEventListener('resize', onChange);
    visualViewport?.removeEventListener('scroll', onChange);
  };
}

function getSnapshot(): number {
  const { visualViewport, innerHeight } = window;
  // A page zoomed by two fingers shows a part of itself too, and that is not the keyboard.
  if (!visualViewport || visualViewport.scale !== 1) return 0;
  const { offsetTop, height } = visualViewport;
  return Math.max(0, Math.round(innerHeight - offsetTop - height));
}

const getServerSnapshot = (): number => 0;

/**
 * How much of the page's bottom the on-screen keyboard covers, in px. Android makes the page shorter instead
 * (`interactiveWidget` of the root layout), so there it is 0; Safari on iPhone and iPad lays the keyboard over the page.
 */
export function useKeyboardInset(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
