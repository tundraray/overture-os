import { describe, expect, it } from 'vitest';

import type { McpToolSettings } from '@overture-os/contracts';
import type { McpServerRow } from '@overture-os/db';

import type { ToolAccess } from '../access-gate';

import {
  mcpAppCallVerdict,
  newToolsAfterRefresh,
  storedMcpTools,
  toMcpTool,
  type ListedMcpTool,
  type McpTool,
} from './mcp-tool';

// Catches: the server's mark winning over the admin's correction, a tool without a mark not read as changing, a
// disabled tool read as enabled, `new_tools` not marking a tool not reviewed, a tool not reviewed trusted as reading
// by the server's mark, a refresh clearing the marks of an earlier one, a known tool trusted as soon as its server
// starts to mark it reading.

/** A stored list item with the server's mark: `true`, `false`, or `null` — the server gave none. */
function listed(tool: string, readOnly: boolean | null): ListedMcpTool {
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
      case: 'not reviewed, mark «reads» — changes until reviewed',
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
      case: 'not reviewed, corrected to «reads»',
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
});

// Catches: a nested argument whose title the card loses, a list index or an untitled level in the way of the title.
describe('toMcpTool', () => {
  it('labels nested arguments by their dotted path, without the items of a list', () => {
    const { display } = toMcpTool('mail', {
      name: 'send',
      inputSchema: {
        type: 'object',
        properties: {
          note: { type: 'string', title: 'Note' },
          message: {
            type: 'object',
            title: 'Message',
            properties: {
              to: { type: 'string', title: 'To' },
              copy: { type: 'string' },
            },
          },
          recipients: {
            type: 'array',
            items: {
              type: 'object',
              properties: { email: { type: 'string', title: 'Email' } },
            },
          },
        },
      },
    });
    expect(display.argLabels).toEqual({
      note: 'Note',
      message: 'Message',
      'message.to': 'To',
      'recipients.email': 'Email',
    });
  });
});

describe('newToolsAfterRefresh', () => {
  it.each<{
    readonly case: string;
    readonly stored: ListedMcpTool[];
    readonly settings?: McpToolSettings;
    readonly marked?: string[];
    readonly refreshed: ListedMcpTool[];
    readonly expected: string[];
  }>([
    {
      case: 'marks an added tool, keeps an earlier mark, drops the mark of a tool no longer listed',
      stored: [
        listed('earlier', true),
        listed('gone', true),
        listed('old', true),
      ],
      marked: ['earlier', 'gone'],
      refreshed: [
        listed('added', false),
        listed('earlier', true),
        listed('old', true),
      ],
      expected: ['added', 'earlier'],
    },
    {
      case: 'marks a tool whose server mark turns from none to «reads»',
      stored: [listed('search', null)],
      refreshed: [listed('search', true)],
      expected: ['search'],
    },
    {
      case: 'marks a tool whose server mark turns from «changes» to «reads»',
      stored: [listed('search', false)],
      refreshed: [listed('search', true)],
      expected: ['search'],
    },
    {
      case: 'marks such a tool under a correction of the admin too',
      stored: [listed('search', false)],
      settings: { search: { readOnly: true } },
      refreshed: [listed('search', true)],
      expected: ['search'],
    },
    {
      case: 'does not mark a tool that stays «reads»',
      stored: [listed('search', true)],
      refreshed: [listed('search', true)],
      expected: [],
    },
    {
      case: 'does not mark a tool that turns from «reads» to «changes» or no mark',
      stored: [listed('search', true), listed('list', true)],
      refreshed: [listed('search', false), listed('list', null)],
      expected: [],
    },
  ])('$case', ({ stored, settings = {}, marked = [], refreshed, expected }) => {
    const before =
      storedMcpTools({
        tools: stored,
        toolSettings: settings,
        newTools: marked,
      }) ?? [];
    expect(newToolsAfterRefresh(before, refreshed)).toEqual(expected);
  });
});

// chat-forms AC-05.4, KD-6: a widget calls only a tool of its own server that the user may use as in the turn's list.
// Catches: a tool of another server, one the admin switched off, a switched-off server or a disabled user let through.
describe('mcpAppCallVerdict', () => {
  /** The `tracker` server with a reading `read` and a reading `off` the admin switched off. */
  function tracker(enabled = true): McpServerRow {
    return {
      name: 'tracker',
      url: 'https://tracker.test/mcp',
      mode: 'shared',
      enabled,
      tools: [listed('read', true), listed('off', true)],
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
  const allowed: ToolAccess = { kind: 'allowed', allows: () => true };

  it.each<[string, McpServerRow | undefined, ToolAccess, string]>([
    ['a tool the server does not list', tracker(), allowed, 'other'],
    ['a tool the admin switched off', tracker(), allowed, 'off'],
    ['a switched-off server', tracker(false), allowed, 'read'],
    ['an unknown server', undefined, allowed, 'read'],
    ['a disabled user', tracker(), { kind: 'owner_disabled' }, 'read'],
  ])('refuses %s', (_, row, access, tool) => {
    expect(mcpAppCallVerdict({ row, access }, tool)).toEqual({
      kind: 'refused',
      reason: 'no_access',
    });
  });
});
