import {
  McpErrorCode,
  type McpCheckFailureReason,
} from '@overture-os/contracts';

/**
 * Codes of an `McpError`: those of the mcp-connect part, and `VALIDATION_FAILED` for a request the body
 * schema cannot refuse alone (a shared token for an `oauth` server) — the controller answers it with 400.
 */
export type McpRefusalCode = McpErrorCode | 'VALIDATION_FAILED';

/**
 * An expected refusal of a registry or connection operation (design-mcp-connect.md, Error handling); the
 * controller maps `code` to its status and passes `reason` of a failed server check to the body.
 */
export class McpError extends Error {
  override readonly name = 'McpError';

  constructor(
    readonly code: McpRefusalCode,
    message: string,
    readonly reason?: McpCheckFailureReason,
  ) {
    super(message);
  }
}

/**
 * The server is not registered — or, for an employee, is not one he may reach: every such case answers the same
 * (personal-token, `PUT .../token`).
 */
export function notFound(name: string): McpError {
  return new McpError(
    McpErrorCode.MCP_SERVER_NOT_FOUND,
    `MCP server ${name} is not registered`,
  );
}
