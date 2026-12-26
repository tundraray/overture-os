import {
  panelStorageKey,
  tabKey,
  type PanelTab,
} from '@/lib/shell/panel-store';

/** Given: the conversation's panel was left open on a sub-agent's tab, as a reload finds it. */
export function saveAgentTab(
  threadId: string,
  agent: { agentId: string; name: string },
): void {
  const tab: PanelTab = { kind: 'agent', ...agent };
  window.localStorage.setItem(
    panelStorageKey(threadId),
    JSON.stringify({ tabs: [tab], selected: tabKey(tab), open: true }),
  );
}
