export const THREAD_ROW_ATTRIBUTE = 'data-thread-row';
export const THREAD_LINK_ATTRIBUTE = 'data-thread-link';
export const THREAD_ACTIONS_ATTRIBUTE = 'data-thread-actions';

export const THREAD_LINK_SELECTOR = `:is(a,button)[${THREAD_LINK_ATTRIBUTE}]`;

/** New chat takes focus when no history row remains. */
const SIDEBAR_NEW_CHAT_SELECTOR = '[data-new-chat]';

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

/**
 * The row that takes the focus of a list's row that left: the nearest surviving one of the previous order, the next one,
 * else the previous one.
 */
export const nearestSurvivingKey = (
  order: readonly string[],
  left: string,
  isThere: (key: string) => boolean,
): string | undefined => {
  const at = order.indexOf(left);
  return (
    order.slice(at + 1).find(isThere) ?? order.slice(0, at).findLast(isThere)
  );
};
