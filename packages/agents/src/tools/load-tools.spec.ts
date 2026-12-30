import { createLogger } from '@overture-os/common';

import type { McpTool } from '../mcp/mcp-tool';

import { loadToolsTool } from './load-tools';
import type { ToolCaller } from './tool';
import type { McpSessionTool } from './tool-registry';

// A call finds the names it gives among the tools the agent may ever call on the step only: the registry already dropped
// those the user has no right to, the constant filter those the agent never calls. Red if the answer tells that an absent
// tool exists or opens it, or opens again what the request holds from its start.

const SILENT = createLogger({ sinks: [], minLevel: 'error' });

function mcpTool(tool: string): McpSessionTool {
  return {
    kind: 'external',
    name: `mcp__logs__${tool}`,
    description: `${tool} the logs`,
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
    mcp: { server: 'logs', tool, readOnly: true } as McpTool,
    serverNote: '',
  };
}

const CALLER = {
  agentId: 'agent-1',
  rootId: 'agent-1',
  ownerId: 'user-1',
  candidates: [mcpTool('search'), mcpTool('tail')],
  ordinaryTools: new Set(['mcp__logs__tail', 'mcp__logs__revoked']),
} as unknown as ToolCaller;

const load = (names: string[]) =>
  loadToolsTool.execute({
    args: { names },
    caller: CALLER,
    callId: 'call-1',
    signal: new AbortController().signal,
    logger: SILENT,
    guard: (async () => ({ outcome: 'done' })) as never,
    toEnd: false,
    deadline: Number.MAX_SAFE_INTEGER,
    yieldSlot: () => {},
  });

it('load_tools opens a known tool once, and says which names are in the list already and which are not there', async () => {
  expect(
    await load([
      'mcp__logs__search',
      'mcp__logs__tail',
      'mcp__secret__search',
      'mcp__logs__revoked',
      'mcp__logs__search',
    ]),
  ).toEqual({
    kind: 'done',
    outcome: 'success',
    text: [
      'Loaded, call them from your next step on: mcp__logs__search.',
      'In your tool list already, without loading: mcp__logs__tail.',
      'There is no tool "mcp__secret__search" among the tools available to you.',
      'There is no tool "mcp__logs__revoked" among the tools available to you.',
    ].join('\n'),
    tools: [
      {
        name: 'mcp__logs__search',
        description: 'search the logs',
        schema: '{"type":"object","properties":{"query":{"type":"string"}}}',
      },
    ],
  });
});

it('load_tools that found nothing succeeds and opens nothing', async () => {
  expect(await load(['mcp__secret__search'])).toEqual({
    kind: 'done',
    outcome: 'success',
    text: 'There is no tool "mcp__secret__search" among the tools available to you.',
  });
});
