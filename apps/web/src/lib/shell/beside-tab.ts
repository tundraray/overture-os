import { createContext, useContext, useMemo } from 'react';
import type { FocusTarget } from '@/lib/focus';
import { useShellServices } from './shell-services';

/**
 * What works differently inside a chat of the panel — the beside conversation's tab or a sub-agent's (feed-widgets
 * design-beside.md, KD-5, «Контекст вкладки беседы рядом»). Only the tab's body provides it; in the main area and on an
 * agent page there is none, and the code that reads it behaves as without the tab.
 */
export type BesideTab = {
  /** Opens `threadId` in the panel's one beside tab; the conversation on screen changes nothing. */
  open: (threadId: string) => void;
};

export const BesideTabContext = createContext<BesideTab | null>(null);

/** The panel's chat around the caller; null outside it. */
export function useBesideTab(): BesideTab | null {
  return useContext(BesideTabContext);
}

/** The value a panel chat's body gives its `BesideTabContext`. */
export function useBesideOpener(): BesideTab {
  const { panel } = useShellServices();
  return useMemo(
    (): BesideTab => ({
      open: (threadId) => {
        const { threadId: onScreen } = panel.getState();
        // The conversation on screen is already there (Invariant 2).
        if (threadId === onScreen) return;
        // As a move to another conversation in the main area, focus goes to its field.
        panel.open(
          onScreen,
          { kind: 'beside', threadId },
          null,
          'beside-composer',
        );
      },
    }),
    [panel],
  );
}

/** The field focus goes to: the tab's own field inside a chat of the panel, the main one elsewhere. */
export function useComposerFocusTarget(): Extract<
  FocusTarget,
  'composer' | 'beside-composer'
> {
  return useBesideTab() === null ? 'composer' : 'beside-composer';
}
