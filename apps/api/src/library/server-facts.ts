import type { McpAccounts, McpRegistry } from '@overture-os/agents';
import type { PanelServerFacts, ServerFacts } from './library.types';

/** The servers the employee may use, from `McpAccounts` (ADR-0014): the input of every view and save. */
export async function serverFacts(
  accounts: Pick<McpAccounts, 'usable'>,
  ownerId: string,
): Promise<ServerFacts> {
  return { usableServers: await accounts.usable(ownerId) };
}

/** The servers usable to the employee and the whole MCP registry: a system record's save and a plugin's release. */
export async function panelServerFacts(
  accounts: Pick<McpAccounts, 'usable'>,
  registry: Pick<McpRegistry, 'list'>,
  ownerId: string,
): Promise<PanelServerFacts> {
  const [facts, servers] = await Promise.all([
    serverFacts(accounts, ownerId),
    registry.list(),
  ]);
  return { ...facts, registryServers: servers.map((server) => server.name) };
}
