import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';

import type { CliTurnRun } from './adapter';

/** The MCP server with the plugins' actions, whose calls the server writes into the history itself. */
export const ACTIONS_SERVER = 'overture';

/**
 * The plugins' actions as an MCP server for the program. A call becomes an open request, which the server checks and
 * answers; a call the program has cancelled, or whose connection is closed, withdraws it.
 */
export function openActionServer(
  actions: CliTurnRun['actions'],
  ask: CliTurnRun['ask'],
): McpServer {
  const mcp = new McpServer(
    { name: ACTIONS_SERVER, version: '1.0.0' },
    { capabilities: { tools: {} } },
  );

  mcp.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: actions.map(({ name, description, argsSchema }) => ({
      name,
      description,
      inputSchema: { ...argsSchema, type: 'object' as const },
    })),
  }));

  mcp.server.setRequestHandler(
    CallToolRequestSchema,
    async ({ params }, { signal }) => {
      const { name: action, arguments: args = {} } = params;
      if (!actions.some(({ name }) => name === action)) {
        throw new McpError(ErrorCode.InvalidParams, 'There is no such action.');
      }

      const reply = await ask(
        { kind: 'action', callId: randomUUID(), action, args },
        signal,
      );

      if (reply.kind !== 'action') {
        throw new Error('An action was answered as another request');
      }

      return {
        content: [{ type: 'text' as const, text: reply.text }],
        isError: reply.outcome !== 'success',
      };
    },
  );

  return mcp;
}
