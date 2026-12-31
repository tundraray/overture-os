import { panelStorageKey, tabKey, type PanelTab } from '@overture-os/client';
import { currentUser } from '@overture-os/contracts/testing';

/** Given: the conversation's panel was left open on a sub-agent's tab, as a reload finds it. */
export function saveAgentTab(
  threadId: string,
  agent: { agentId: string; name: string },
  userId: string = currentUser().id,
): void {
  const tab: PanelTab = { kind: 'agent', ...agent };

  window.localStorage.setItem(
    panelStorageKey(userId, threadId),
    JSON.stringify({ tabs: [tab], selected: tabKey(tab), open: true }),
  );
}
