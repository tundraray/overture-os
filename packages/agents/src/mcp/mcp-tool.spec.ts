import type { McpToolSettings } from '@overture-os/contracts';
import type { McpServerRow } from '@overture-os/db';
import { describe, expect, it } from 'vitest';
import type { ToolAccess } from '../access-gate';
import {
  type McpTool,
  mcpAppCallVerdict,
  newToolsAfterRefresh,
  storedMcpTools,
} from './mcp-tool';

// access-levels UC-3: AC-36.4, AC-36.5, AC-36.6. Catches: the server's mark winning over the admin's
// correction, a tool without a mark not read as changing, a disabled tool read as enabled, `new_tools` not
// marking a tool new, a new tool trusted as reading by the server's mark before the admin reviewed it, a refresh
// clearing the marks of an earlier one.

/** A stored list item with the server's mark: `true`, `false`, or `null` — the server gave none. */
function listed(tool: string, readOnly: boolean | null): unknown {
  return {
    name: `mcp__tracker__${tool}`,
    server: 'tracker',
    tool,
    description: '',
    inputSchema: { type: 'object' },
    readOnly,
    display: {},
  };
}

interface Row {
  readonly case: string;
  readonly mark: boolean | null;
  readonly settings: McpToolSettings;
  readonly newTools: string[];
  readonly expected: Partial<McpTool>;
}

describe('storedMcpTools', () => {
  it.each<Row>([
    {
      case: 'mark «reads», corrected to «changes»',
      mark: true,
      settings: { search: { readOnly: false } },
      newTools: [],
      expected: {
        readOnly: false,
        serverReadOnly: true,
        overridden: true,
        enabled: true,
        isNew: false,
      },
    },
    {
      case: 'no mark, corrected to «reads»',
      mark: null,
      settings: { search: { readOnly: true } },
      newTools: [],
      expected: {
        readOnly: true,
        serverReadOnly: null,
        overridden: true,
        enabled: true,
        isNew: false,
      },
    },
    {
      case: 'no mark, no correction — changes',
      mark: null,
      settings: {},
      newTools: [],
      expected: {
        readOnly: false,
        serverReadOnly: null,
        overridden: false,
        enabled: true,
        isNew: false,
      },
    },
    {
      case: 'mark «reads», no correction',
      mark: true,
      settings: { other: { readOnly: false } },
      newTools: [],
      expected: {
        readOnly: true,
        serverReadOnly: true,
        overridden: false,
        enabled: true,
        isNew: false,
      },
    },
    {
      case: 'disabled by the admin',
      mark: false,
      settings: { search: { enabled: false } },
      newTools: [],
      expected: {
        readOnly: false,
        serverReadOnly: false,
        overridden: false,
        enabled: false,
        isNew: false,
      },
    },
    {
      case: 'new, mark «reads» — changes until reviewed',
      mark: true,
      settings: {},
      newTools: ['search'],
      expected: {
        readOnly: false,
        serverReadOnly: true,
        overridden: false,
        enabled: true,
        isNew: true,
      },
    },
    {
      case: 'new, corrected to «reads»',
      mark: false,
      settings: { search: { readOnly: true } },
      newTools: ['search'],
      expected: {
        readOnly: true,
        serverReadOnly: false,
        overridden: true,
        enabled: true,
        isNew: true,
      },
    },
  ])('reads $case', ({ mark, settings, newTools, expected }) => {
    const [tool] =
      storedMcpTools({
        tools: [listed('search', mark)],
        toolSettings: settings,
        newTools,
      }) ?? [];
    expect(tool).toMatchObject(expected);
  });

  it('keeps the new marks of earlier refreshes and drops those of tools no longer listed', () => {
    expect(
      newToolsAfterRefresh(
        ['earlier', 'gone'],
        ['added'],
        ['added', 'earlier', 'old'],
      ),
    ).toEqual(['added', 'earlier']);
  });
});

// chat-forms AC-05.4, KD-6: a widget calls only a read tool of its own server that the user may use as in the turn's
// list. Catches: a changing tool sent, a tool of another server, one the admin switched off, one the gate does not
// allow, a personal server without the user's account, a switched-off server or a disabled user let through.
describe('mcpAppCallVerdict', () => {
  /** The `tracker` server with a reading `read`, a changing `write` and a reading `off` the admin switched off. */
  function tracker(mode: string, enabled = true): McpServerRow {
    return {
      name: 'tracker',
      url: 'https://tracker.test/mcp',
      mode,
      enabled,
      tools: [
        listed('read', true),
        listed('write', false),
        listed('off', true),
        listed('denied', true),
      ],
      toolSettings: { off: { enabled: false } },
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
  const allowed: ToolAccess = {
    kind: 'allowed',
    allows: (tool) => tool.server === 'tracker' && tool.tool !== 'denied',
  };

  it.each<
    [string, McpServerRow | undefined, ToolAccess, boolean, string, string]
  >([
    [
      'a read tool of a shared server',
      tracker('shared'),
      allowed,
      false,
      'read',
      'allowed',
    ],
    [
      'a read tool of a connected personal server',
      tracker('oauth'),
      allowed,
      true,
      'read',
      'allowed',
    ],
    [
      'a changing tool',
      tracker('shared'),
      allowed,
      false,
      'write',
      'not_read_only',
    ],
    [
      'a tool the server does not list',
      tracker('shared'),
      allowed,
      false,
      'other',
      'no_access',
    ],
    [
      'a tool the admin switched off',
      tracker('shared'),
      allowed,
      false,
      'off',
      'no_access',
    ],
    [
      'a tool the gate does not allow',
      tracker('shared'),
      allowed,
      false,
      'denied',
      'no_access',
    ],
    [
      'a personal server without an account',
      tracker('token'),
      allowed,
      false,
      'read',
      'no_access',
    ],
    [
      'a switched-off server',
      tracker('shared', false),
      allowed,
      false,
      'read',
      'no_access',
    ],
    ['an unknown server', undefined, allowed, false, 'read', 'no_access'],
    [
      'a disabled user',
      tracker('shared'),
      { kind: 'owner_disabled' },
      false,
      'read',
      'no_access',
    ],
  ])('%s', (_, row, access, connected, tool, expected) => {
    const verdict = mcpAppCallVerdict({ row, access, connected }, tool);

    expect(verdict.kind === 'allowed' ? 'allowed' : verdict.reason).toBe(
      expected,
    );
  });
});
