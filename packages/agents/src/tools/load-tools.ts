import { z } from 'zod';

import type { HistoryEntry } from '../session/history-entries';
import { descriptionLine } from '../start/chat-listing';
import type { OutsideAgentTool } from './tool';
import { type SessionTool, toolDefinitionOf } from './tool-registry';

/**
 * The own tool that loads the schemas of the step's deferred tools: its MCP tools and the tools registered as
 * `deferred`.
 */
export const LOAD_TOOLS_TOOL = 'load_tools';

/** Arguments of `load_tools`. */
const LoadToolsArgsSchema = z.object({
  names: z
    .array(z.string().min(1))
    .min(1)
    .describe(
      'The names of the tools to load, as the lists of tools you may load give them',
    ),
});
type LoadToolsArgs = z.infer<typeof LoadToolsArgsSchema>;

const DESCRIPTION = [
  'Load the schemas of the tools you need, in one call: from your next step on they are in your tool list with their full schemas.',
  'The platform tells you which tools you may load, by name, in its lists of tools; the newest text of a list is the one in force. Load only tools these lists name.',
].join('\n');

/** A catalogue line: the tool's name and the first line of its description, the name alone without one. */
export function catalogueLine(tool: SessionTool): string {
  const firstLine = descriptionLine(
    tool.description.split('\n').find((line) => line.trim() !== '') ?? '',
  );
  const name = descriptionLine(tool.name);
  return firstLine === '' ? `- ${name}` : `- ${name} — ${firstLine}`;
}

/** A loaded tool as the result reads it: its name, its description and its argument schema, as the model is shown them. */
function toolReading(tool: SessionTool): string {
  const { name, description, schema } = toolDefinitionOf(tool);
  return [
    `Tool ${name}`,
    description,
    `Arguments (JSON Schema): ${schema}`,
  ].join('\n');
}

/**
 * `load_tools`: a call finds the names it gives among the tools the step may load (`caller.loadable`) only, so a tool
 * the user has no right to is never found. Always a success: each found tool's reading, one line for each other name.
 * Read-only, without a card. The log carries ids and names, never schemas or descriptions.
 */
export const loadToolsTool: OutsideAgentTool<LoadToolsArgs> = {
  name: LOAD_TOOLS_TOOL,
  readOnly: true,
  description: DESCRIPTION,
  argsSchema: LoadToolsArgsSchema,
  mode: 'outside',
  async execute({ args, caller, callId, logger }) {
    const startedAt = Date.now();
    const loaded: string[] = [];
    const notFound: string[] = [];
    // An unknown name and a tool without a right read the same.
    const text = [...new Set(args.names)]
      .map((name) => {
        const tool = caller.loadable.find(
          (candidate) => candidate.name === name,
        );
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
