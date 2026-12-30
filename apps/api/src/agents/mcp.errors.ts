import type { HttpException } from '@nestjs/common';

import {
  McpError,
  type McpAppToolAnswer,
  type McpRefusalCode,
} from '@overture-os/agents';
import type {
  AppToolRefusedError,
  McpAppRefusalReason,
  McpAppToolResult,
} from '@overture-os/contracts';

import { apiError, httpError, httpErrorWith } from '../common/api-error';

/** HTTP status of each refusal of the MCP registry and accounts (design-mcp-connect.md, Error handling). */
const STATUS_OF: Record<McpRefusalCode, number> = {
  MCP_SERVER_NOT_FOUND: 404,
  MCP_SERVER_NAME_TAKEN: 409,
  MCP_SERVER_CHECK_FAILED: 422,
  MCP_SERVER_INCOMPLETE: 409,
  MCP_ACCOUNT_REQUIRED: 409,
  MCP_TOOL_NOT_FOUND: 404,
  // A shared token sent for an `oauth` server: a body the schema alone cannot refuse.
  VALIDATION_FAILED: 400,
};

/**
 * Runs an MCP registry or accounts operation and answers its `McpError` with its status, body `ApiErrorSchema`; a
 * failed server check carries its `reason`. Any other error leaves as it came.
 */
export async function mcpAnswer<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    if (!(error instanceof McpError)) throw error;
    throw apiError(
      STATUS_OF[error.code],
      error.code,
      error.message,
      error.reason,
    );
  }
}

/** 409 `MCP_APP_REFUSED`: why the rights refused an MCP call of a widget or an app, and which call, `mcp__<server>__<tool>`. */
export function mcpAppRefused(
  reason: McpAppRefusalReason,
  tool: string,
): HttpException {
  return httpErrorWith('MCP_APP_REFUSED', {
    reason,
    tool,
  } satisfies Pick<AppToolRefusedError, 'reason' | 'tool'>);
}

/** The HTTP answer of an MCP tool call of a widget or an app: its result, 409 naming the call, or 502 with the reason. */
export function mcpAppToolResult(
  answer: McpAppToolAnswer,
  tool: string,
): McpAppToolResult {
  switch (answer.kind) {
    case 'result':
      return answer.result;
    case 'refused':
      throw mcpAppRefused(answer.reason, tool);
    case 'failed':
      throw httpError('MCP_APP_FAILED', answer.reason);
  }
}
