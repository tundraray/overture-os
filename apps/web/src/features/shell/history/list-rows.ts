import { SECTION_ACTIONS_ATTRIBUTE } from './section-header';
import { THREAD_LINK_ATTRIBUTE } from '@/components/thread-menu';
import {
  THREAD_ACTIONS_ATTRIBUTE,
  THREAD_ROW_ATTRIBUTE,
} from './thread-history-item';

/* Where the list's rows and stops are in the DOM: what its focus moves read. */

export const THREAD_LINK_SELECTOR = `a[${THREAD_LINK_ATTRIBUTE}]`;

/** SB-03 "New chat": the only control inside the sidebar with this shortcut. */
const SIDEBAR_NEW_CHAT_SELECTOR =
  '[data-slot="sidebar"] [aria-keyshortcuts="Control+Shift+O Meta+Shift+O"]';

export function rowsOf(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(`[${THREAD_ROW_ATTRIBUTE}]`),
  );
}

const isRowOf = (threadId: string) => (row: HTMLElement) =>
  row.getAttribute(THREAD_ROW_ATTRIBUTE) === threadId;

/**
 * UXRD 7.4, removing threads that are not open: the first thread link after the last of them, else the nearest one
 * before it, skipping the removed rows, else SB-03. Read before the rows leave the list.
 */
export function focusTargetAfterRemoval(
  root: HTMLElement,
  threadIds: readonly string[],
): HTMLElement | null {
  const rows = rowsOf(root);
  const removed = (row: HTMLElement): boolean =>
    threadIds.some((threadId) => isRowOf(threadId)(row));
  const index = rows.findLastIndex(removed);
  const neighbours =
    index === -1
      ? []
      : [...rows.slice(index + 1), ...rows.slice(0, index).reverse()];
  for (const row of neighbours.filter((row) => !removed(row))) {
    const link = row.querySelector<HTMLElement>(THREAD_LINK_SELECTOR);
    if (link !== null) return link;
  }
  return root.ownerDocument.querySelector<HTMLElement>(
    SIDEBAR_NEW_CHAT_SELECTOR,
  );
}

export function linkOfRow(
  root: HTMLElement,
  entryId: string,
): HTMLElement | null {
  return (
    rowsOf(root)
      .find(isRowOf(entryId))
      ?.querySelector<HTMLElement>(THREAD_LINK_SELECTOR) ?? null
  );
}

/** The first of these conversations still in the list, else the list's first link, else "New chat". */
export function focusTargetAmong(
  root: HTMLElement,
  entryIds: readonly string[],
): HTMLElement | null {
  for (const entryId of entryIds) {
    const link = linkOfRow(root, entryId);
    if (link !== null) return link;
  }
  return (
    root.querySelector<HTMLElement>(THREAD_LINK_SELECTOR) ??
    root.ownerDocument.querySelector<HTMLElement>(SIDEBAR_NEW_CHAT_SELECTOR)
  );
}

export function sectionActionsOf(
  root: HTMLElement,
  sectionId: string,
): HTMLElement | null {
  return (
    Array.from(
      root.querySelectorAll<HTMLElement>(`[${SECTION_ACTIONS_ATTRIBUTE}]`),
    ).find(
      (button) => button.getAttribute(SECTION_ACTIONS_ATTRIBUTE) === sectionId,
    ) ?? null
  );
}

/** The SB-07 «⋯» of a row: DLG-01 returns focus there when cancelled. */
export function actionsButtonOf(
  root: HTMLElement,
  threadId: string,
): HTMLElement | null {
  return (
    rowsOf(root)
      .find(isRowOf(threadId))
      ?.querySelector<HTMLElement>(`[${THREAD_ACTIONS_ATTRIBUTE}]`) ?? null
  );
}
