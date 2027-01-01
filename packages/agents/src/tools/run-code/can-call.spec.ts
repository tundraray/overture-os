import type { SessionTool } from '../tool-registry';

import { canCallOf } from './can-call';

// the "Can call" list holds the session's MCP tools named in the script
// as a whole word, changing first, then reading, each group by first mention.

function mcpTool(server: string, tool: string, readOnly: boolean): SessionTool {
  const name = `mcp__${server}__${tool}`;
  return {
    kind: 'external',
    name,
    description: tool,
    inputSchema: { type: 'object' },
    mcp: {
      name,
      server,
      tool,
      description: tool,
      inputSchema: { type: 'object' },
      readOnly,
      serverReadOnly: readOnly,
      overridden: false,
      enabled: true,
      isNew: false,
      display: {},
    },
    serverNote: '',
  };
}

const SESSION_TOOLS: readonly SessionTool[] = [
  // readOnlyHint: true
  mcpTool('logs', 'search_logs', true),
  // readOnlyHint: false
  mcpTool('backoffice', 'create_incident_note', false),
  // no annotations
  mcpTool('backoffice', 'close_ticket', false),
  // readOnlyHint: true
  mcpTool('logs', 'search', true),
];

describe('the "Can call" list holds the session\'s MCP tools named in the script, changing first', () => {
  it.each([
    [
      'three names: changing first, each group by first mention',
      [
        "const logs = await callTool('mcp__logs__search_logs', { query: 'timeout' });",
        "await callTool('mcp__backoffice__close_ticket', { id: 'T-1' });",
        "await callTool('mcp__backoffice__create_incident_note', { text: 'done' });",
      ].join('\n'),
      [
        { name: 'mcp__backoffice__close_ticket', changes: true },
        { name: 'mcp__backoffice__create_incident_note', changes: true },
        { name: 'mcp__logs__search_logs', changes: false },
      ],
    ],
    [
      'a longer name does not give its prefix',
      "await callTool('mcp__logs__search_logs', { query: 'x' });",
      [{ name: 'mcp__logs__search_logs', changes: false }],
    ],
  ])('%s', (_case, script, expected) => {
    expect(canCallOf(script, SESSION_TOOLS)).toEqual(expected);
  });
});
