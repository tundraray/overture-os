import type { McpTool } from '../mcp/mcp-tool';

import { searchTools } from './search-tools';
import type { McpSessionTool } from './tool-registry';

function tool(
  name: string,
  description: string,
  readOnly = true,
): McpSessionTool {
  return {
    kind: 'external',
    name: `mcp__shop__${name}`,
    description,
    inputSchema: { type: 'object', title: name },
    mcp: { server: 'shop', tool: name, readOnly } as McpTool,
    serverNote: '',
  };
}

const TOOLS = [
  tool('list_customers', 'Lists customers'),
  tool('get_order', 'Reads one order'),
  tool('cancel_order', 'Cancels an Order of a customer', false),
  tool('find_order', 'Finds orders of a customer'),
];

// Catches: a script that gets the wrong tool first, the whole catalogue instead of a match, or a changing tool shown as
// a reading one.
describe('the search of tools', () => {
  it.each<[string, string, string[]]>([
    [
      'more matched words first, equal ones in the order of the set',
      'ORDER customer',
      ['cancel_order', 'find_order', 'list_customers', 'get_order'],
    ],
    ['an exact name', 'mcp__shop__get_order', ['get_order']],
    ['no match', 'invoice', []],
    ['an empty query', '  ', []],
  ])('%s', (_, query, names) => {
    expect(searchTools(TOOLS, query).map(({ name }) => name)).toEqual(
      names.map((name) => `mcp__shop__${name}`),
    );
  });

  it('gives what a call needs and marks a tool that changes data', () => {
    expect(searchTools(TOOLS, 'cancel_order')).toEqual([
      {
        name: 'mcp__shop__cancel_order',
        description: 'Cancels an Order of a customer',
        changes: true,
        args: { type: 'object', title: 'cancel_order' },
      },
    ]);

    expect(searchTools(TOOLS, 'get_order')[0]?.changes).toBe(false);
  });

  it('gives at most 20 tools', () => {
    const many = Array.from({ length: 25 }, (_, index) =>
      tool(`report_${index}`, 'Builds a report'),
    );

    expect(searchTools(many, 'report')).toHaveLength(20);
  });
});
