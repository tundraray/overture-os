import { argumentsSchema } from './load-tools';
import type { McpSessionTool } from './tool-registry';

/** The most tools one search returns. */
const FOUND_MAX = 20;

/** A tool a script found: what it needs to call it. */
export interface FoundTool {
  /** The name `callTool` takes. */
  readonly name: string;
  readonly description: string;
  /** The tool changes data: only a `write` script whose code names it may call it. */
  readonly changes: boolean;
  /** The JSON Schema of the arguments. */
  readonly args: unknown;
}

/**
 * The tools whose name or description holds a word of the query, in any case: those with more of its words first,
 * equal ones in the order of `tools`. An empty query finds nothing.
 */
export function searchTools(
  tools: readonly McpSessionTool[],
  query: string,
): FoundTool[] {
  const words = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))];
  return tools
    .map((tool) => {
      const text = `${tool.name}\n${tool.description}`.toLowerCase();
      return {
        tool,
        matched: words.filter((word) => text.includes(word)).length,
      };
    })
    .filter(({ matched }) => matched > 0)
    .sort((left, right) => right.matched - left.matched)
    .slice(0, FOUND_MAX)
    .map(({ tool }) => ({
      name: tool.name,
      description: tool.description,
      changes: !tool.mcp.readOnly,
      args: argumentsSchema(tool),
    }));
}
