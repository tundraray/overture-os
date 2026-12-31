import { z } from 'zod';

import type {
  McpAccountRow,
  McpAccountsRepository,
  McpServerRow,
  McpServersRepository,
} from '@overture-os/db';

import { createSearchMemoryTool } from './memory/memory-search';
import type { AgentTool, ToolDeclaration } from './tool';
import { loggedArgsOf, sessionToolOf, ToolRegistry } from './tool-registry';

// Security review: a call to a tool the agent's list does not hold must not put its raw arguments in the log.
it('the logged arguments of a tool outside the list are its keys only', () => {
  expect(
    loggedArgsOf([], {
      name: 'create_record',
      args: { kind: 'agent', prompt: 'the whole record' },
    }),
  ).toStrictEqual({ keys: ['kind', 'prompt'] });
});

// The model may leave out or misname an argument: a tool that reads it for the log must not break the step, and what the
// tool hides must not reach the log.
describe('the logged arguments of a tool that hides its text', () => {
  const tool: AgentTool<{ text: string }> = {
    name: 'note',
    description: '',
    argsSchema: z.strictObject({ text: z.string() }),
    mode: 'in_commit',
    loggedArgs: ({ text }) => ({ textChars: text.length }),
    execute: async () => ({ kind: 'done', outcome: 'success', text: '' }),
  };

  const search = createSearchMemoryTool({
    search: { search: async () => '' },
  });

  const declaration: ToolDeclaration = {
    tools: ['note', search.name],
    servers: [],
    root: true,
    startable: [],
    listDelegation: false,
    scripts: [],
  };

  const listed = [
    sessionToolOf(tool, 'own', declaration),
    sessionToolOf(search, 'own', declaration),
  ];

  it.each<[string, string, unknown, unknown]>([
    ['that fit', 'note', { text: 'secret' }, { textChars: 6 }],
    ['without a required one', 'note', {}, { keys: [] }],
    ['of a wrong shape', 'note', { body: 'secret' }, { keys: ['body'] }],
    ['that are not an object', 'note', null, null],
    [
      'of a memory search: the length of the question only',
      search.name,
      { query: 'where Anya lives' },
      { queryLength: 16 },
    ],
  ])('arguments %s', (_, name, args, expected) => {
    expect(loggedArgsOf(listed, { name, args })).toEqual(expected);
  });
});

// the servers `connect_server` names are the declared enabled ones (the registry reads
// only those) in a personal mode, without the owner's account, with at least one tool the admin left on that the gate
// allows him; a disabled owner gets none.
// Catches: a shared server, a connected one, or one without a right offered for connection.
describe('the servers an owner may connect', () => {
  const ALLOWED = 'search';

  function server(
    name: string,
    mode: string,
    tools: { tool: string; enabled?: boolean }[],
  ): McpServerRow {
    return {
      name,
      url: `https://${name}.test/mcp`,
      mode,
      enabled: true,
      tools: tools.map(({ tool }) => ({
        name: `mcp__${name}__${tool}`,
        server: name,
        tool,
        description: '',
        inputSchema: { type: 'object' },
        readOnly: true,
        display: {},
      })),
      toolSettings: Object.fromEntries(
        tools
          .filter(({ enabled }) => enabled === false)
          .map(({ tool }) => [tool, { enabled: false }]),
      ),
      newTools: [],
      sharedToken: null,
      oauthServer: null,
      oauthClientId: null,
      oauthClientSecret: null,
      note: '',
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
  }

  const allows = {
    kind: 'allowed' as const,
    allows: (tool: { tool: string }) => tool.tool === ALLOWED,
  };

  it.each<[string, McpServerRow, string[], boolean, string[]]>([
    [
      'a token server without an account',
      server('t', 'token', [{ tool: ALLOWED }]),
      [],
      true,
      ['t'],
    ],
    [
      'an oauth server without an account',
      server('o', 'oauth', [{ tool: ALLOWED }]),
      [],
      true,
      ['o'],
    ],
    [
      'a shared server',
      server('s', 'shared', [{ tool: ALLOWED }]),
      [],
      true,
      [],
    ],
    [
      'a connected server',
      server('t', 'token', [{ tool: ALLOWED }]),
      ['t'],
      true,
      [],
    ],
    [
      'a server whose only tool is not allowed',
      server('t', 'token', [{ tool: 'delete' }]),
      [],
      true,
      [],
    ],
    [
      'a server whose allowed tool the admin switched off',
      server('t', 'token', [{ tool: ALLOWED, enabled: false }]),
      [],
      true,
      [],
    ],
    [
      'a disabled owner',
      server('t', 'token', [{ tool: ALLOWED }]),
      [],
      false,
      [],
    ],
  ])('%s', async (_, row, connected, ownerActive, expected) => {
    const registry = new ToolRegistry(
      {
        enabledWithTools: async () => [row],
      } as unknown as McpServersRepository,
      {
        listOwned: async () =>
          connected.map(
            (name) => ({ server: name, accessToken: 'token' }) as McpAccountRow,
          ),
      } as unknown as McpAccountsRepository,
      {
        tools: async () => (ownerActive ? allows : { kind: 'owner_disabled' }),
      },
    );

    const { connectable } = await registry.toolsFor('owner', {
      tools: [],
      servers: [row.name],
      root: true,
      startable: [],
      listDelegation: false,
      scripts: [],
    });

    expect(connectable.map(({ server: name }) => name)).toEqual(expected);
  });
});
