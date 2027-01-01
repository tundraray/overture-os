import { tabKey, type PanelTab } from '@overture-os/client';
import { currentUser } from '@overture-os/contracts/testing';

/** The conversation's panel was left open on `tab`, as a reload finds it. */
export function savePanelTab(
  threadId: string,
  tab: PanelTab,
  userId: string = currentUser().id,
): void {
  window.localStorage.setItem(
    `aos_panel_tabs:${userId}:${threadId}`,
    JSON.stringify({ tabs: [tab], selected: tabKey(tab), open: true }),
  );
}
