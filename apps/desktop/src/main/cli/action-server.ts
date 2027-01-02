import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';

import type { CallResult, CliTurnRun } from './adapter';

/** The MCP server with the plugins' actions, whose calls come into the history as the app runs them. */
export const ACTIONS_SERVER = 'overture';

const TIMED_OUT =
  'The action ran out of time and was stopped. Part of its changes may have been made. What it gave by then:';

type Action = CliTurnRun['actions'][number];

/** Runs an action on this computer. `cancelled` — the program no longer waits, or its connection is closed. */
export type CallAction = (
  action: Action,
  args: Record<string, unknown>,
  cancelled: AbortSignal,
) => Promise<CallResult>;

/** The plugins' actions as an MCP server for the program. */
export function openActionServer(
  actions: readonly Action[],
  call: CallAction,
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
      const { name, arguments: args = {} } = params;
      const action = actions.find((known) => known.name === name);
      if (action === undefined) {
        throw new McpError(ErrorCode.InvalidParams, 'There is no such action.');
      }

      const { outcome, text, timedOut } = await call(action, args, signal);
      return {
        content: [
          ...(timedOut ? [{ type: 'text' as const, text: TIMED_OUT }] : []),
          { type: 'text' as const, text },
        ],
        isError: outcome !== 'success',
      };
    },
  );

  return mcp;
}
