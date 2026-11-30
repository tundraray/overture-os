import type { AgentsMcp } from '@overture-os/agents';
import type { PanelServerFacts, ServerFacts } from './library.types';

/** The servers the employee may use, from `AgentsMcp` (ADR-0014): the input of every view and save. */
export async function serverFacts(
  mcp: Pick<AgentsMcp, 'usable'>,
  ownerId: string,
): Promise<ServerFacts> {
  return { usableServers: await mcp.usable(ownerId) };
}

/** The servers usable to the employee and the whole MCP registry: a system record's save and a plugin's release. */
export async function panelServerFacts(
  mcp: Pick<AgentsMcp, 'usable' | 'list'>,
  ownerId: string,
): Promise<PanelServerFacts> {
  const [facts, registry] = await Promise.all([
    serverFacts(mcp, ownerId),
    mcp.list(),
  ]);
  return { ...facts, registryServers: registry.map((server) => server.name) };
}
