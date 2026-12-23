import { createLogger } from '@overture-os/common';

import type { McpTool } from '../mcp/mcp-tool';
import { createLoadToolsTool } from './load-tools';
import type { ToolCaller } from './tool';
import type { McpSessionTool } from './tool-registry';

// deferred-tools design-agents.md §Contract Definitions «`load_tools`», AC-02.1, AC-02.2, FR-02: a call finds the
// names it gives among the step's MCP tools only — the registry already dropped the tools the user has no right
// to — and answers a success: each found tool with its description and its schema as the model is shown them, one
// and the same line for an absent name — unknown or without a right, the same case here — even when nothing is found.
// Catches: the schema of a tool without a right in the result, or a line that tells such a tool exists.

const SILENT = createLogger({ sinks: [], minLevel: 'error' });
const CALLER = {
  agentId: 'agent-1',
  rootId: 'agent-1',
  ownerId: 'user-1',
} as ToolCaller;

const SEARCH_SCHEMA = {
  type: 'object',
  properties: { query: { type: 'string' } },
  required: ['query'],
} as const;

function mcpTool(
  server: string,
  tool: string,
  serverNote = '',
): McpSessionTool {
  return {
    kind: 'external',
    name: `mcp__${server}__${tool}`,
    description: `Search the ${server} logs\nReturns matching lines.`,
    inputSchema: SEARCH_SCHEMA,
    mcp: { server, tool, readOnly: true } as McpTool,
    serverNote,
  };
}

/** The step's MCP tools: `mcp__logs__search` is allowed; `mcp__secret__search` exists, the user has no right to it. */
const STEP_MCP_TOOLS = [mcpTool('logs', 'search')];

const LOGS_READING = [
  'Tool mcp__logs__search',
  'Search the logs logs\nReturns matching lines.',
  'Arguments (JSON Schema): {"type":"object","properties":{"query":{"type":"string"}},"required":["query"]}',
].join('\n');

describe('load_tools gives the schemas of the step MCP tools only', () => {
  it.each<[string, string[], string]>([
    [
      'a found name and an absent one (unknown or without a right)',
      ['mcp__logs__search', 'mcp__secret__search'],
      [
        LOGS_READING,
        'There is no tool "mcp__secret__search" among the tools available to you. If it is already in your tool list, call it directly, without load_tools.',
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
      'There is no tool "mcp__secret__search" among the tools available to you. If it is already in your tool list, call it directly, without load_tools.',
    ],
  ])('%s', async (_, names, text) => {
    const tool = createLoadToolsTool(STEP_MCP_TOOLS);

    const result = await tool.execute({
      args: { names },
      caller: CALLER,
      callId: 'call-1',
      signal: new AbortController().signal,
      logger: SILENT,
      guard: (async () => ({ outcome: 'done' })) as never,
      toEnd: false,
    });

    expect(result).toEqual({ kind: 'done', outcome: 'success', text });
  });
});

// mcp-source-notes KD-3 (AC-02.1, AC-02.3, DC-4): a server with a note gets one line `Server <name> — <note>` right
// before its first tool, the note on one line; a server without a note, or with whitespace only, adds no line.
// Catches: the note repeated per tool, a note's line break forging a catalogue line, a line for a server without a note.
describe('the load_tools catalogue puts a note line before its server tools', () => {
  const RULE_LINES = 3;
  const TRACKER_NOTE = 'Support tickets.\n\n  Use for  history.';

  it.each<[string, McpSessionTool[], string[]]>([
    [
      'a server with a multi-line note, then one without',
      [
        mcpTool('tracker', 'search', TRACKER_NOTE),
        mcpTool('tracker', 'get', TRACKER_NOTE),
        mcpTool('wiki', 'search'),
      ],
      [
        'Server tracker — Support tickets. Use for history.',
        '- mcp__tracker__search — Search the tracker logs',
        '- mcp__tracker__get — Search the tracker logs',
        '- mcp__wiki__search — Search the wiki logs',
      ],
    ],
    [
      'a whitespace-only note is no note',
      [mcpTool('wiki', 'search', ' \n ')],
      ['- mcp__wiki__search — Search the wiki logs'],
    ],
  ])('%s', (_, mcpTools, catalogue) => {
    const tool = createLoadToolsTool(mcpTools);

    expect(tool.description.split('\n').slice(RULE_LINES)).toEqual(catalogue);
  });
});
