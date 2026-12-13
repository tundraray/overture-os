import { z } from 'zod';

import { McpServerNameSchema } from '../access/mcp';

/** The type of an MCP App's widget resource (chat-forms KD-5): the only one the `mcp-apps` route serves. */
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

/** The address scheme of an MCP App's widget resource. */
export const MCP_APP_URI_PREFIX = 'ui://';

/** The longest `ui://` address the route takes. */
const MCP_APP_URI_MAX_LENGTH = 2048;

const McpAppUriSchema = z
  .string()
  .max(MCP_APP_URI_MAX_LENGTH)
  .startsWith(MCP_APP_URI_PREFIX);

const ReadResourceParamsSchema = z.object({
  serverId: McpServerNameSchema,
  uri: McpAppUriSchema,
});

/**
 * Body of POST /api/agents/:agentId/mcp-apps (chat-forms, «Операции»): the request `McpAppsRemoteHost` sends for a
 * widget in the agent's conversation. `params.serverId` is the server's name. Any other method, or an address that
 * is not `ui://`, is 400 `VALIDATION_FAILED`.
 */
export const McpAppRequestSchema = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('mcp-apps/read-resource'),
    params: ReadResourceParamsSchema,
  }),
  z.object({
    method: z.literal('resources/read'),
    params: ReadResourceParamsSchema,
  }),
  z.object({
    method: z.literal('tools/call'),
    params: z.object({
      serverId: McpServerNameSchema,
      name: z.string().min(1),
      arguments: z.record(z.string(), z.unknown()).optional(),
    }),
  }),
  z.object({
    method: z.literal('resources/list'),
    params: z.unknown().optional(),
  }),
]);
export type McpAppRequest = z.infer<typeof McpAppRequestSchema>;

/** The widget of an MCP App: its HTML and the CSP and permissions of the resource's `_meta.ui`. */
export const McpAppResourceSchema = z.object({
  uri: z.string(),
  mimeType: z.literal(MCP_APP_MIME_TYPE),
  html: z.string(),
  meta: z.record(z.string(), z.unknown()).optional(),
});
export type McpAppResource = z.infer<typeof McpAppResourceSchema>;

/** The result of a widget's `tools/call`, secrets masked. */
export const McpAppToolResultSchema = z.object({
  content: z.array(z.unknown()),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
  isError: z.boolean().optional(),
});
export type McpAppToolResult = z.infer<typeof McpAppToolResultSchema>;

/** The answer of `resources/list`: the route lists no resource. */
export const McpAppResourceListSchema = z.object({
  resources: z.array(z.never()),
});
type McpAppResourceList = z.infer<typeof McpAppResourceListSchema>;

export type McpAppResponse =
  McpAppResource | McpAppToolResult | McpAppResourceList;

/**
 * Why a widget's request is refused (KD-6): `no_access` — the server or the tool is not open to the user;
 * `not_read_only` — the tool's effective class changes something.
 */
export const McpAppRefusalReasonSchema = z.enum(['no_access', 'not_read_only']);
export type McpAppRefusalReason = z.infer<typeof McpAppRefusalReasonSchema>;

/**
 * Why the server gave no answer (502 `MCP_APP_FAILED`): `transport_failure` — it did not answer; `auth_required` —
 * the user has no account of it.
 */
export const McpAppFailureReasonSchema = z.enum([
  'transport_failure',
  'auth_required',
]);
export type McpAppFailureReason = z.infer<typeof McpAppFailureReasonSchema>;
