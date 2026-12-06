import { createContext, useContext } from 'react';
import type { FocusTarget } from '@/lib/focus';

/**
 * What works differently inside the beside conversation's tab (feed-widgets design-beside.md, KD-5, «Контекст вкладки
 * беседы рядом»). Only the tab's body provides it; in the main area, on an agent page and in a nested feed there is none,
 * and the code that reads it behaves as without the tab.
 */
export type BesideTab = {
  /** Opens `threadId` in this tab, in place of the conversation there; the conversation on screen changes nothing. */
  open: (threadId: string) => void;
};

export const BesideTabContext = createContext<BesideTab | null>(null);

/** The beside conversation's tab around the caller; null outside it. */
export function useBesideTab(): BesideTab | null {
  return useContext(BesideTabContext);
}

/** The field focus goes to: the tab's own field inside the beside conversation's tab, the main one elsewhere. */
export function useComposerFocusTarget(): Extract<
  FocusTarget,
  'composer' | 'beside-composer'
> {
  return useBesideTab() === null ? 'composer' : 'beside-composer';
}
