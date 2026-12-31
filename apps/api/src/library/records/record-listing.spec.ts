import { describe, expect, it } from 'vitest';

import { recordListText, type UsableServer } from './record-listing';

const JIRA: UsableServer = { server: 'jira', tools: ['search_issues'] };
const NO_TOOLS: UsableServer = { server: 'logs', tools: [] };

// Which servers are named.
describe('recordListText', () => {
  it.each([
    {
      label: 'a server without an allowed tool is not named',
      records: [],
      servers: [JIRA, NO_TOOLS],
      has: ['You see no library records.', '- jira: search_issues'],
      lacks: ['logs'],
    },
    {
      label: 'no usable server',
      records: [],
      servers: [NO_TOOLS],
      has: ['You may use no MCP server.'],
      lacks: ['logs'],
    },
  ])('$label', ({ records, servers, has, lacks }) => {
    const text = recordListText(records, servers);
    for (const part of has) expect(text).toContain(part);
    for (const part of lacks) expect(text).not.toContain(part);
  });
});
