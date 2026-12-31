import { z } from 'zod';

import {
  ConfirmationSchema,
  CurrentUserSchema,
  DesktopLoginQuerySchema,
  McpServerNameSchema,
  ThreadIdSchema,
} from '@overture-os/contracts';

const CardTargetSchema = z.object({
  from: z.literal('card'),
  threadId: ThreadIdSchema,
  server: McpServerNameSchema,
  decisionId: ConfirmationSchema.options[0].shape.decisionId,
});

const AccountTargetSchema = z.object({
  from: z.literal('account'),
  server: McpServerNameSchema,
});

/** What a sign-in to an MCP server was started from: its card in a conversation or its row on "My access". */
export const McpConnectTargetSchema = z.discriminatedUnion('from', [
  CardTargetSchema,
  AccountTargetSchema,
]);
export type McpConnectTarget = z.infer<typeof McpConnectTargetSchema>;

/** Which sign-in a target is: a card's by its decision, one from "My access" by its server. */
export const mcpConnectKey = (target: McpConnectTarget): string =>
  target.from === 'card'
    ? `card:${target.decisionId}`
    : `account:${target.server}`;

const desktopFields = {
  userId: CurrentUserSchema.shape.id,
  port: DesktopLoginQuerySchema.shape.port,
  state: DesktopLoginQuerySchema.shape.state,
};

/** What Desktop hands to the browser; `userId` is the employee signed in to Desktop. */
export const DesktopMcpReturnSchema = z.discriminatedUnion('from', [
  CardTargetSchema.extend(desktopFields),
  AccountTargetSchema.extend(desktopFields),
]);
export type DesktopMcpReturn = z.infer<typeof DesktopMcpReturnSchema>;

export const mcpConnectUrl = (server: string, decision?: string): string => {
  const path = `/api/mcp/connections/${encodeURIComponent(server)}/connect`;
  return decision === undefined
    ? path
    : `${path}?decision=${encodeURIComponent(decision)}`;
};

export function desktopMcpCallback(port: number) {
  return new URL(`http://127.0.0.1:${port}/mcp-connected`);
}

/**
 * The outcome of a sign-in the API hands back in the page's address: `?connected=<server>` or
 * `?error=connect_failed[&server=<server>]`. The server is absent when the return matched no connection request.
 * Anyone can write such an address: text that is no server's name is no outcome.
 */
export type McpConnectReturn =
  | { readonly kind: 'connected'; readonly server: string }
  | { readonly kind: 'failed'; readonly server: string | null };

/** The server whose row an address of "My access" leads to; next to `error`, the server that failed to connect. */
export const MCP_SERVER_PARAM = 'server';

export function mcpConnectReturnOf(
  params: URLSearchParams,
): McpConnectReturn | null {
  const connected = McpServerNameSchema.safeParse(params.get('connected'));
  if (connected.success) return { kind: 'connected', server: connected.data };
  if (params.get('error') !== 'connect_failed') return null;

  const named = params.get(MCP_SERVER_PARAM);
  if (!named) return { kind: 'failed', server: null };

  const failed = McpServerNameSchema.safeParse(named);
  return failed.success ? { kind: 'failed', server: failed.data } : null;
}

/** The address of a page without the outcome of a sign-in and without the row it led to. */
export function withoutMcpReturn(address: string): string {
  const { pathname, searchParams, hash } = new URL(address, 'http://page');

  for (const name of ['connected', 'error', MCP_SERVER_PARAM]) {
    searchParams.delete(name);
  }

  const query = searchParams.size > 0 ? `?${searchParams.toString()}` : '';
  return pathname + query + hash;
}
