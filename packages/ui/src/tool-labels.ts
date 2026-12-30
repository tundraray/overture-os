/** How a tool call reads for the user: the tool's title and its arguments' labels by key. */
export type ToolLabels = {
  title: string;
  args: Readonly<Record<string, string>>;
};

/**
 * The labels of a built-in tool from the catalogue by its name (UXRD MC-9); `null` for a tool the catalogue
 * does not hold, which then reads by its name. `tools` is the page's catalogue (`useMessages().tools`). Only
 * a call with `server === null` is a built-in tool's.
 */
export function builtinToolLabels(
  tools: Readonly<Record<string, ToolLabels>>,
  tool: string,
): ToolLabels | null {
  return Object.hasOwn(tools, tool) ? tools[tool] : null;
}

/**
 * A tool call as its block knows it: an MCP call carries its server's title and labels, a call of a plugin's action the
 * action's title.
 */
type ToolCall = {
  tool: string;
  server: string | null;
  toolTitle?: string | null;
  actionTitle?: string | undefined;
  argLabels?: Readonly<Record<string, string>>;
};

/**
 * The title and argument labels a tool-call block shows (UXRD MC-9): a built-in tool's from the catalogue,
 * an MCP tool's from its server, sent with the call; a plugin's action reads by the catalogue too, else by the title its
 * call carries. Without any, the title is the tool's name.
 */
export function toolCallLabels(
  tools: Readonly<Record<string, ToolLabels>>,
  { tool, server, toolTitle, actionTitle, argLabels }: ToolCall,
): { title: string; args: Readonly<Record<string, string>> | undefined } {
  const builtin = server === null ? builtinToolLabels(tools, tool) : null;
  const mcpTitle = server === null ? null : (toolTitle ?? null);
  return {
    title: builtin?.title ?? actionTitle ?? mcpTitle ?? tool,
    args: builtin?.args ?? argLabels,
  };
}
