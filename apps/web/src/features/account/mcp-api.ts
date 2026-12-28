import { mcpConnectUrl } from '@overture-os/client';
import { z } from 'zod';
import {
  McpConnectionSchema,
  type McpConnection,
  type SaveMcpTokenBody,
} from '@overture-os/contracts';
import { apiRequest } from '@/lib/api/api-request';

const McpConnectionListSchema = z.array(McpConnectionSchema);

/** Enabled personal-OAuth and personal-token servers the user may use, by name, with his account status. */
function connections(): Promise<McpConnection[]> {
  return apiRequest({
    path: '/api/mcp/connections',
    schema: McpConnectionListSchema,
  });
}

/** 204, also when the user has no account on the server. */
async function disconnect(server: string): Promise<void> {
  await apiRequest({
    path: `/api/mcp/connections/${encodeURIComponent(server)}`,
    method: 'DELETE',
  });
}

/** 204: saves or replaces the user's own token on a personal-token server (personal-token KD-1). */
async function saveToken(server: string, token: string): Promise<void> {
  const body: SaveMcpTokenBody = { token };
  await apiRequest({
    path: `/api/mcp/connections/${encodeURIComponent(server)}/token`,
    method: 'PUT',
    body,
  });
}

export const mcpApi = {
  connections,
  disconnect,
  saveToken,
  connectUrl: mcpConnectUrl,
};
