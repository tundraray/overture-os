import { useContext, useEffect, useSyncExternalStore } from 'react';
import { awaitingLabel } from '@/features/agents/awaiting-count';
import { ShellServicesContext } from '@/features/shell/shell-actions';

export const APP_NAME = 'Overture OS';

/** The tab title of a page inside the app: its parts, outermost last, then the app's name. */
export const pageTitle = (...parts: string[]): string =>
  [...parts, APP_NAME].join(' — ');

/** The awaiting-decisions prefix MC-8 as this hook writes it: `(2) `, `(99+) `. */
const AWAITING_PREFIX = /^\(\d+\+?\) /;

const noSubscription = (): (() => void) => () => {};

/** Decisions waiting for the employee; 0 outside the shell, where there is no session and no count. */
function useAwaitingCount(): number {
  const awaitingCount = useContext(ShellServicesContext)?.awaitingCount;
  return useSyncExternalStore(
    awaitingCount?.subscribe ?? noSubscription,
    () => awaitingCount?.getState().count ?? 0,
    () => 0,
  );
}

/**
 * Sets the browser tab title and keeps it: Next puts the layout's own `<title>` into the head when its
 * metadata arrives, which on a direct load can be after this effect ran, so every change of the head that
 * leaves another title is undone. Inside the shell the title starts with the count of waiting decisions
 * (attention-push KD-5, MC-8): it is written and compared together with the title, or the observers would wipe it.
 * `undefined` keeps the current title and changes only its prefix, so the count stays current meanwhile.
 */
export function useDocumentTitle(title: string | undefined): void {
  const count = useAwaitingCount();
  const prefix = count > 0 ? `(${awaitingLabel(count)}) ` : '';

  useEffect(() => {
    const apply = (): void => {
      const page = title ?? document.title.replace(AWAITING_PREFIX, '');
      const next = prefix + page;
      if (document.title !== next) document.title = next;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => observer.disconnect();
  }, [title, prefix]);
}
