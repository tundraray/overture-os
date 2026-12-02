import * as React from 'react';

const MOBILE_BREAKPOINT = 768;
const MOBILE_QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(MOBILE_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

/** The viewport is narrower than 768 px now; for code outside render, which `useIsMobile` serves. */
export function isMobileViewport(): boolean {
  return window.innerWidth < MOBILE_BREAKPOINT;
}

const getSnapshot = isMobileViewport;

// The server cannot know the viewport width; it renders the desktop branch, as before hydration.
function getServerSnapshot() {
  return false;
}

export function useIsMobile() {
  return React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
