import { useSyncExternalStore } from 'react';

/** The page is not told that the computer's zone changed, so it is read again whenever the employee acts. */
const ACTS = ['focus', 'pointerdown', 'keydown'] as const;

function subscribe(onChange: () => void): () => void {
  for (const act of ACTS) window.addEventListener(act, onChange, true);

  return () => {
    for (const act of ACTS) window.removeEventListener(act, onChange, true);
  };
}

const computerZone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The computer's time zone, also after it changes while the window is open. */
export const useComputerTimeZone = (): string =>
  useSyncExternalStore(subscribe, computerZone);
