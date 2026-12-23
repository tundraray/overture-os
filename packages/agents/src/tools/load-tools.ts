import { z } from 'zod';

import type { HistoryEntry } from '../session/history-entries';
import { descriptionLine } from '../start/chat-listing';
import type { OutsideAgentTool } from './tool';
import { isMcp, type SessionTool } from './tool-registry';

/**
 * The own tool that loads the schemas of the step's deferred tools: its MCP tools and the tools registered as
 * `deferred`.
 */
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

/** A catalogue line: the tool's name and the first line of its description, the name alone without one. */
function catalogueLine(tool: SessionTool): string {
  const firstLine = descriptionLine(
    tool.description.split('\n').find((line) => line.trim() !== '') ?? '',
  );
  const name = descriptionLine(tool.name);
  return firstLine === '' ? `- ${name}` : `- ${name} — ${firstLine}`;
}

/**
 * The catalogue's lines (mcp-source-notes KD-3): before the first tool of a server with a note, the line
 * `Server <name> — <note>`, the note on one line; the registry gives a server's tools together. A server
 * without a note, and a tool of no server, add nothing.
 */
function catalogueLines(deferredTools: readonly SessionTool[]): string[] {
  return deferredTools.flatMap((tool, index) => {
    if (!isMcp(tool)) return [catalogueLine(tool)];
    const note = descriptionLine(tool.serverNote);
    const previous = deferredTools[index - 1];
    const firstOfServer =
      previous === undefined ||
      !isMcp(previous) ||
      previous.mcp.server !== tool.mcp.server;
    return firstOfServer && note !== ''
      ? [`Server ${tool.mcp.server} — ${note}`, catalogueLine(tool)]
      : [catalogueLine(tool)];
  });
}

/** The JSON Schema of a tool's arguments: an MCP tool's as its server gave it, a zod schema as the model receives it. */
export function argumentsSchema(tool: SessionTool): unknown {
  return isMcp(tool)
    ? tool.inputSchema
    : z.toJSONSchema(tool.inputSchema, {
        io: 'input',
        unrepresentable: 'any',
      });
}

/** A loaded tool as the result reads it: its name, its description and its argument schema, as the model is shown them. */
function toolReading(tool: SessionTool): string {
  return [
    `Tool ${tool.name}`,
    tool.description,
    `Arguments (JSON Schema): ${JSON.stringify(argumentsSchema(tool))}`,
  ].join('\n');
}

/**
 * `load_tools` of one step: its description is the rule and the catalogue of the step's deferred tools, in the
 * order of the step's list; a call finds the names it gives among the same tools only, so a tool the user has no
 * right to is never found. Always a success: each found tool's reading, one line for each other name. Read-only,
 * without a card. The log carries ids and names, never schemas or descriptions.
 */
export function createLoadToolsTool(
  deferredTools: readonly SessionTool[],
): OutsideAgentTool<LoadToolsArgs> {
  return {
    name: LOAD_TOOLS_TOOL,
    readOnly: true,
    description: [LOAD_RULE, ...catalogueLines(deferredTools)].join('\n'),
    argsSchema: LoadToolsArgsSchema,
    mode: 'outside',
    async execute({ args, caller, callId, logger }) {
      const startedAt = Date.now();
      const loaded: string[] = [];
      const notFound: string[] = [];
      // An unknown name and a tool without a right read the same (AC-02.2).
      const text = [...new Set(args.names)]
        .map((name) => {
          const tool = deferredTools.find(
            (candidate) => candidate.name === name,
          );
          if (tool === undefined) {
            notFound.push(name);
            return `There is no tool "${name}" among the tools available to you. If it is already in your tool list, call it directly, without load_tools.`;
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
 * The step's deferred tools a successful `load_tools` among the entries named, in the order of first
 * loading, each once; a name the step's deferred tools lack is dropped.
 */
export function loadedTools(
  entries: readonly HistoryEntry[],
  deferredTools: readonly SessionTool[],
): SessionTool[] {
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
    (name) => deferredTools.find((tool) => tool.name === name) ?? [],
  );
}
