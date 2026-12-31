import { useEffect } from 'react';
import { useStore } from 'zustand';

import { isHeld, useShellServices } from '@overture-os/ui';

/** Marks the spare history entry pushed while unsaved changes are held. */
const GUARD_KEY = '__leaveGuard';

const historyState = (): Record<string, unknown> => {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null ? { ...state } : {};
};

const isGuardCurrent = (): boolean => GUARD_KEY in historyState();

/** A spare entry with the same address and App Router's own state: the browser's Back pops it instead of leaving. */
const pushGuard = (): void => {
  window.history.pushState(
    { ...historyState(), [GUARD_KEY]: true },
    '',
    window.location.href,
  );
};

/**
 * Before a navigation: the spare entry becomes a plain one, so the new screen replaces it and nothing steps back
 * under App Router. Tells whether there was one.
 */
export const takeSpareEntry = (): boolean => {
  const { [GUARD_KEY]: spare, ...state } = historyState();
  if (spare === undefined) return false;

  window.history.replaceState(state, '', window.location.href);
  return true;
};

/** The next `popstate` is ours (the spare entry dropped): it stops at App Router, which has restored the same screen. */
const swallowNextPopState = (): void => {
  window.addEventListener(
    'popstate',
    (event) => event.stopImmediatePropagation(),
    { capture: true, once: true },
  );
};

/**
 * The leave question for what no link or button sees: closing the tab and the browser's Back. While `leaveGuard` holds
 * unsaved changes, `beforeunload` makes the browser ask its own question, and a spare history entry turns Back into the
 * same question: "Stay" puts the spare entry back, "Leave without saving" goes one more step back to the previous
 * screen. Once the hold is released without a navigation the spare entry is dropped again; a navigation takes its place
 * (`takeSpareEntry`).
 *
 * App Router has no API for this. Chrome calls the `popstate` listeners of `window` in the order they were added, so
 * App Router restores the entry below first: it has the same address, and the screen stays as it is.
 */
export function useLeaveGuardHistory(): void {
  const { leaveGuard } = useShellServices();
  const holding = useStore(leaveGuard, (state) => isHeld(state));

  useEffect(() => {
    if (!holding) return;

    const onBeforeUnload = (event: BeforeUnloadEvent): void =>
      event.preventDefault();

    const onPopState = (event: PopStateEvent): void => {
      // Released (left through the question or saved): the step back is a real navigation for App Router.
      if (!isHeld(leaveGuard.getState())) return;

      event.stopImmediatePropagation();

      void leaveGuard.confirmLeave().then((leave) => {
        if (leave) window.history.back();
        else pushGuard();
      });
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('popstate', onPopState, { capture: true });
    pushGuard();

    // Still on the spare entry and nothing held again: step off it; the entry below has the same screen.
    const dropGuard = (): void => {
      if (isHeld(leaveGuard.getState()) || !isGuardCurrent()) return;

      swallowNextPopState();
      window.history.back();
    };

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('popstate', onPopState, { capture: true });
      // A release is often followed at once by a navigation (a link, "New chat", delete): the drop waits a task,
      // and finds no spare entry when the navigation has taken it.
      window.setTimeout(dropGuard, 0);
    };
  }, [holding, leaveGuard]);
}
