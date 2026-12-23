import { createLogger } from '@overture-os/common';

import type { McpTool } from '../mcp/mcp-tool';
import { loadToolsTool } from './load-tools';
import type { ToolCaller } from './tool';
import type { McpSessionTool } from './tool-registry';

// A call finds the names it gives among the tools the step may load only — the registry already dropped the tools the
// user has no right to — and answers a success: each found tool with its description and its schema as the model is
// shown them, one and the same line for an absent name, unknown or without a right, even when nothing is found.
// Red if the result gives the schema of a tool without a right, or a line that tells such a tool exists.

const SILENT = createLogger({ sinks: [], minLevel: 'error' });
const SEARCH_SCHEMA = {
  type: 'object',
  properties: { query: { type: 'string' } },
  required: ['query'],
} as const;

function mcpTool(server: string, tool: string): McpSessionTool {
  return {
    kind: 'external',
    name: `mcp__${server}__${tool}`,
    description: `Search the ${server} logs\nReturns matching lines.`,
    inputSchema: SEARCH_SCHEMA,
    mcp: { server, tool, readOnly: true } as McpTool,
    serverNote: '',
  };
}

/** The step may load `mcp__logs__search`; `mcp__secret__search` exists, the user has no right to it. */
const CALLER = {
  agentId: 'agent-1',
  rootId: 'agent-1',
  ownerId: 'user-1',
  loadable: [mcpTool('logs', 'search')],
} as unknown as ToolCaller;

const LOGS_READING = [
  'Tool mcp__logs__search',
  'Search the logs logs\nReturns matching lines.',
  'Arguments (JSON Schema): {"type":"object","properties":{"query":{"type":"string"}},"required":["query"]}',
].join('\n');

describe('load_tools gives the schemas of the tools the step may load only', () => {
  it.each<[string, string[], string]>([
    [
      'a found name and an absent one (unknown or without a right)',
      ['mcp__logs__search', 'mcp__secret__search'],
      [
        LOGS_READING,
        'There is no tool "mcp__secret__search" among the tools available to you.',
      ].join('\n\n'),
    ],
    [
      'a name given twice reads once',
      ['mcp__logs__search', 'mcp__logs__search'],
      LOGS_READING,
    ],
    [
      'nothing found is still a success',
      ['mcp__secret__search'],
      'There is no tool "mcp__secret__search" among the tools available to you.',
    ],
  ])('%s', async (_, names, text) => {
    const result = await loadToolsTool.execute({
      args: { names },
      caller: CALLER,
      callId: 'call-1',
      signal: new AbortController().signal,
      logger: SILENT,
      guard: (async () => ({ outcome: 'done' })) as never,
    });

    expect(result).toEqual({ kind: 'done', outcome: 'success', text });
  });
});
