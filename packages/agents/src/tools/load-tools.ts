import { z } from 'zod';

import type { HistoryEntry } from '../session/history-entries';
import { descriptionLine } from '../start/chat-listing';
import type { OutsideAgentTool } from './tool';
import type { McpSessionTool } from './tool-registry';

/** The own tool that loads the schemas of the step's MCP tools (deferred-tools design-agents.md, KD-2). */
export const LOAD_TOOLS_TOOL = 'load_tools';

/** Arguments of `load_tools` (DD §Contract Definitions «`load_tools`»). */
const LoadToolsArgsSchema = z.object({
  names: z
    .array(z.string().min(1))
    .min(1)
    .describe('The names of the tools to load, as the catalogue lists them'),
});
type LoadToolsArgs = z.infer<typeof LoadToolsArgsSchema>;

/** What the model reads of `load_tools` above its catalogue lines (DD «Описание `load_tools`»). */
const LOAD_RULE = [
  'Load the schemas of the tools you need, in one call: from your next step on they are in your tool list with their full schemas.',
  'Call only tools from this catalogue.',
  'Tools you may load, by name:',
].join('\n');

/** A catalogue line (KD-5): the tool's name and the first line of its server's description, the name alone without one. */
function catalogueLine(tool: McpSessionTool): string {
  const firstLine = descriptionLine(
    tool.description.split('\n').find((line) => line.trim() !== '') ?? '',
  );
  const name = descriptionLine(tool.name);
  return firstLine === '' ? `- ${name}` : `- ${name} — ${firstLine}`;
}

/**
 * The catalogue's lines (mcp-source-notes KD-3): before the first tool of a server with a note, the line
 * `Server <name> — <note>`, the note on one line; the registry gives a server's tools together. A server
 * without a note adds nothing.
 */
function catalogueLines(mcpTools: readonly McpSessionTool[]): string[] {
  return mcpTools.flatMap((tool, index) => {
    const note = descriptionLine(tool.serverNote);
    const firstOfServer = mcpTools[index - 1]?.mcp.server !== tool.mcp.server;
    return firstOfServer && note !== ''
      ? [`Server ${tool.mcp.server} — ${note}`, catalogueLine(tool)]
      : [catalogueLine(tool)];
  });
}

/** A loaded tool as the result reads it: its name, its description and its argument schema, as the model is shown them. */
function toolReading(tool: McpSessionTool): string {
  return [
    `Tool ${tool.name}`,
    tool.description,
    `Arguments (JSON Schema): ${JSON.stringify(tool.inputSchema)}`,
  ].join('\n');
}

/**
 * `load_tools` of one step (KD-2): its description is the rule and the catalogue of the step's MCP tools, in the
 * registry's order; a call finds the names it gives among the same tools only, so a tool the employee has no right to
 * is never found. Always a success: each found tool's reading, one line for each other name. Read-only, without a
 * card. The log carries ids and names, never schemas or descriptions.
 */
export function createLoadToolsTool(
  mcpTools: readonly McpSessionTool[],
): OutsideAgentTool<LoadToolsArgs> {
  return {
    name: LOAD_TOOLS_TOOL,
    readOnly: true,
    description: [LOAD_RULE, ...catalogueLines(mcpTools)].join('\n'),
    argsSchema: LoadToolsArgsSchema,
    mode: 'outside',
    async execute({ args, caller, callId, logger }) {
      const startedAt = Date.now();
      const loaded: string[] = [];
      const notFound: string[] = [];
      // An unknown name and a tool without a right read the same (AC-02.2).
      const text = [...new Set(args.names)]
        .map((name) => {
          const tool = mcpTools.find((candidate) => candidate.name === name);
          if (tool === undefined) {
            notFound.push(name);
            return `There is no tool "${name}" among the tools available to you.`;
          }
          loaded.push(name);
          return toolReading(tool);
        })
        .join('\n\n');
      logger.info('tools loaded', {
        agentId: caller.agentId,
        rootId: caller.rootId,
        ownerId: caller.ownerId,
        callId,
        names: args.names,
        loaded,
        notFound,
        durationMs: Date.now() - startedAt,
      });
      return { kind: 'done', outcome: 'success', text };
    },
  };
}

/**
 * The step's MCP tools a successful `load_tools` among the entries named (KD-4, KD-5), in the order of first
 * loading, each once; a name the step's MCP tools lack is dropped.
 */
export function loadedMcpTools(
  entries: readonly HistoryEntry[],
  mcpTools: readonly McpSessionTool[],
): McpSessionTool[] {
  const names = entries.flatMap((entry) => {
    if (
      entry.kind !== 'tool_result' ||
      entry.content.tool !== LOAD_TOOLS_TOOL ||
      entry.content.server !== null ||
      entry.content.outcome !== 'success'
    )
      return [];
    const args = LoadToolsArgsSchema.safeParse(entry.content.args);
    return args.success ? args.data.names : [];
  });
  return [...new Set(names)].flatMap(
    (name) => mcpTools.find((tool) => tool.name === name) ?? [],
  );
}
