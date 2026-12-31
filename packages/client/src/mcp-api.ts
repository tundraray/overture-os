import { z } from 'zod';

import {
  McpConnectionSchema,
  type McpConnection,
  type SaveMcpTokenBody,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';

const McpConnectionListSchema = z.array(McpConnectionSchema);

const connectionRoute = (server: string): string =>
  `/api/mcp/connections/${encodeURIComponent(server)}`;

export const mcpApi = {
  /** Enabled personal-OAuth and personal-token servers the user may use, by name, with their account status. */
  connections: (): Promise<McpConnection[]> =>
    apiRequest({
      path: '/api/mcp/connections',
      schema: McpConnectionListSchema,
    }),
  /** 204, also when the user has no account on the server. */
  disconnect: (server: string): Promise<void> =>
    apiRequest({ path: connectionRoute(server), method: 'DELETE' }),
  /** 204: saves or replaces the user's own token on a personal-token server. */
  saveToken: (server: string, token: string): Promise<void> =>
    apiRequest({
      path: `${connectionRoute(server)}/token`,
      method: 'PUT',
      body: { token } satisfies SaveMcpTokenBody,
    }),
};
