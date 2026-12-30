import type { AgentNode, HistoryEntry } from '@overture-os/contracts';

export type LaunchReport = Pick<
  Extract<HistoryEntry, { kind: 'child_report' }>['content'],
  'agentId' | 'text' | 'toolCalls' | 'durationMs'
> & { createdAt: string };

/**
 * What the subagent block reads from a launch call: the agents it started, in launch order (KD-4), and the last
 * reports of those of them whose report the feed holds (KD-5).
 */
export type LaunchData = {
  agentIds: readonly string[];
  reports: readonly LaunchReport[];
};

export function launchNodesOf(
  children: readonly AgentNode[],
  agentIds: readonly string[],
): (AgentNode | null)[] {
  const byId = new Map<string, AgentNode>();
  const walk = (nodes: readonly AgentNode[]): void => {
    for (const node of nodes) {
      byId.set(node.agentId, node);
      walk(node.children);
    }
  };
  walk(children);
  return agentIds.map((id) => byId.get(id) ?? null);
}
