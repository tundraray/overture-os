import { z } from 'zod';
import {
  McpConnectionSchema,
  type McpConnection,
  type SaveMcpTokenBody,
} from '@overture-os/contracts';
import { apiRequest } from '@/lib/api/api-request';

const McpConnectionListSchema = z.array(McpConnectionSchema);

/**
 * The list the last read in this tab answered: the feed names a server's mode and address from it without a read of
 * its own (personal-token C3 web); empty until the first read.
 */
let lastRead: readonly McpConnection[] = [];
const readListeners = new Set<() => void>();

/** Enabled personal-OAuth and personal-token servers the employee may use, by name, with his account status. */
async function connections(): Promise<McpConnection[]> {
  const rows = await apiRequest({
    path: '/api/mcp/connections',
    schema: McpConnectionListSchema,
  });
  lastRead = rows;
  readListeners.forEach((listener) => listener());
  return rows;
}

/** Calls `listener` after each read of the connections; returns the unsubscribe (`useSyncExternalStore`). */
function onConnectionsRead(listener: () => void): () => void {
  readListeners.add(listener);
  return () => {
    readListeners.delete(listener);
  };
}

const changeListeners = new Set<() => void>();

/** Calls `listener` after each change of the employee's connections made in this tab; returns the unsubscribe. */
function onConnectionsChanged(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

/** Tells the readers of `connections()` to read again: a connection was saved or removed in this tab. */
function connectionsChanged(): void {
  changeListeners.forEach((listener) => listener());
}

/** 204, also when the employee has no account on the server. */
async function disconnect(server: string): Promise<void> {
  await apiRequest({
    path: `/api/mcp/connections/${encodeURIComponent(server)}`,
    method: 'DELETE',
  });
  connectionsChanged();
}

/** 204: saves or replaces the employee's own token on a personal-token server (personal-token KD-1). */
async function saveToken(server: string, token: string): Promise<void> {
  const body: SaveMcpTokenBody = { token };
  await apiRequest({
    path: `/api/mcp/connections/${encodeURIComponent(server)}/token`,
    method: 'PUT',
    body,
  });
  connectionsChanged();
}

/**
 * The connect route answers 302 to the authorization server, so the tab goes to this address instead of a request.
 * `decision` — the connect card it starts from: the return then lands in the card's conversation (KD-4).
 */
function connectUrl(server: string, decision?: string): string {
  const path = `/api/mcp/connections/${encodeURIComponent(server)}/connect`;
  return decision === undefined
    ? path
    : `${path}?decision=${encodeURIComponent(decision)}`;
}

export const mcpApi = {
  connections,
  lastRead: (): readonly McpConnection[] => lastRead,
  onConnectionsRead,
  disconnect,
  saveToken,
  connectUrl,
  onConnectionsChanged,
  connectionsChanged,
};
