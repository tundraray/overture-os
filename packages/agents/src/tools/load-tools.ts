import { z } from 'zod';

import { descriptionLine } from '../start/chat-listing';

import type { OutsideAgentTool } from './tool';
import { toolDefinitionOf, type SessionTool } from './tool-registry';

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

/** One line per outcome a name may have; an absent name reads the same whether it is unknown or without a right. */
function resultLines(names: {
  readonly loaded: readonly string[];
  readonly listed: readonly string[];
  readonly notFound: readonly string[];
}): string[] {
  return [
    ...(names.loaded.length === 0
      ? []
      : [
          `Loaded, call them from your next step on: ${names.loaded.join(', ')}.`,
        ]),
    ...(names.listed.length === 0
      ? []
      : [
          `In your tool list already, without loading: ${names.listed.join(', ')}.`,
        ]),
    ...names.notFound.map(
      (name) => `There is no tool "${name}" among the tools available to you.`,
    ),
  ];
}

/**
 * `load_tools`: a call finds the names it gives among the tools the agent may ever call on this step
 * (`caller.candidates`) only, so a tool the user has no right to is never found. Always a success: the text says what
 * became of each name, and the result keeps the descriptions of the opened tools; a tool the start of the request
 * holds for the agent itself is not opened. Read-only, without a card. The log carries ids and names, never schemas or
 * descriptions.
 */
export const loadToolsTool: OutsideAgentTool<LoadToolsArgs> = {
  name: LOAD_TOOLS_TOOL,
  readOnly: true,
  description: DESCRIPTION,
  argsSchema: LoadToolsArgsSchema,
  mode: 'outside',
  async execute({ args, caller, callId, logger }) {
    const startedAt = Date.now();
    const opened: SessionTool[] = [];
    const listed: string[] = [];
    const notFound: string[] = [];
    for (const name of new Set(args.names)) {
      const tool = caller.candidates.find(
        (candidate) => candidate.name === name,
      );
      if (tool === undefined) notFound.push(name);
      else if (caller.ordinaryTools.has(name)) listed.push(name);
      else opened.push(tool);
    }
    const loaded = opened.map((tool) => tool.name);
    logger.info('tools loaded', {
      agentId: caller.agentId,
      rootId: caller.rootId,
      ownerId: caller.ownerId,
      callId,
      names: args.names,
      loaded,
      listed,
      notFound,
      durationMs: Date.now() - startedAt,
    });
    return {
      kind: 'done',
      outcome: 'success',
      text: resultLines({ loaded, listed, notFound }).join('\n'),
      ...(opened.length === 0 ? {} : { tools: opened.map(toolDefinitionOf) }),
    };
  },
};
