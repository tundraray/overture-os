const MCP_TOOL_PREFIX = 'mcp';

export function mcpToolName(serverId: string, tool: string): string {
  return `${MCP_TOOL_PREFIX}__${serverId}__${tool}`;
}

/** The name has the shape of an MCP tool's (`mcpToolName`); every other tool is the platform's. */
export function isMcpToolName(name: string): boolean {
  return name.startsWith(`${MCP_TOOL_PREFIX}__`);
}

/**
 * The server and the tool of a name in the shape `mcpToolName` builds; `null` for any other name. A server's name
 * is kebab-case, so the first `__` after the prefix ends it.
 */
export function mcpToolNameParts(
  name: string,
): { readonly server: string; readonly tool: string } | null {
  if (!isMcpToolName(name)) return null;

  const rest = name.slice(`${MCP_TOOL_PREFIX}__`.length);
  const split = rest.indexOf('__');
  if (split <= 0 || split + 2 === rest.length) return null;

  return { server: rest.slice(0, split), tool: rest.slice(split + 2) };
}
