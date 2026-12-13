import type { Logger } from '@overture-os/common';
import type { McpServerRow, McpServersRepository } from '@overture-os/db';
import { describe, expect, it } from 'vitest';
import type { AuditRecord, ToolAccess } from '../access-gate';
import type { McpAccounts } from './mcp-accounts';
import { type McpAppScope, McpApps } from './mcp-apps';
import type { McpClient } from './mcp-client';

// Catches: an app reaching a tool the viewer has no right to, a
// changing or unmarked tool sent from an app, a refusal without its audit record or with unmasked arguments, an
// app's call written as a widget's, a widget's audit record changed by the app source.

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

const TRACKER: McpServerRow = {
  name: 'tracker',
  url: 'https://tracker.test/mcp',
  mode: 'shared',
  enabled: true,
  tools: [
    listed('search', true),
    listed('write', false),
    listed('unmarked', null),
    listed('denied', true),
  ],
  toolSettings: {},
  newTools: [],
  sharedToken: 'token',
  oauthServer: null,
  oauthClientId: null,
  oauthClientSecret: null,
  note: '',
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

const ACCESS: ToolAccess = {
  kind: 'allowed',
  allows: (tool) => tool.tool !== 'denied',
};

function loggerDouble(): Logger {
  const logger: Logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger,
  };
  return logger;
}

function bridge() {
  const audits: AuditRecord[] = [];
  const sent: string[] = [];
  const apps = new McpApps(
    { find: async () => TRACKER } as unknown as McpServersRepository,
    { tools: async () => ACCESS },
    async (entry) => void audits.push(entry),
    {
      callTool: async (options: { request: { name: string } }) => {
        sent.push(options.request.name);
        return {
          kind: 'result',
          result: { content: [{ type: 'text', text: 'found s3cret' }] },
        };
      },
    } as unknown as McpClient,
    {
      credentialsFor: async () => ({
        kind: 'ready',
        url: TRACKER.url,
        auth: { kind: 'bearer', token: 'token' },
        rejected: async () => {},
      }),
    } as unknown as Pick<McpAccounts, 'credentialsFor'>,
    (text) => text.replaceAll('s3cret', '[masked]'),
    loggerDouble(),
    { mcpCallTimeoutMs: 1000 },
  );
  return { apps, audits, sent };
}

const APP: McpAppScope = {
  ownerId: 'viewer',
  server: 'tracker',
  source: { kind: 'app', appId: 'app-1' },
};
const WIDGET: McpAppScope = {
  ownerId: 'viewer',
  server: 'tracker',
  source: { kind: 'widget', agentId: 'agent-1' },
};
const ARGS = { query: 's3cret' };
const MASKED_ARGS = { query: '[masked]' };

describe('McpApps.callTool', () => {
  it.each<[string, McpAppScope, string, string, AuditRecord, string[]]>([
    [
      'an app calling a tool the viewer has no right to',
      APP,
      'denied',
      'no_access',
      {
        kind: 'access_denied',
        actor: 'viewer',
        objectType: 'app',
        objectId: 'app-1/tracker/denied',
        outcome: 'rejected',
        reason: 'no_access',
        after: MASKED_ARGS,
      },
      [],
    ],
    [
      'an app calling a changing tool',
      APP,
      'write',
      'not_read_only',
      {
        kind: 'access_denied',
        actor: 'viewer',
        objectType: 'app',
        objectId: 'app-1/tracker/write',
        outcome: 'rejected',
        reason: 'not_read_only',
        after: MASKED_ARGS,
      },
      [],
    ],
    [
      'an app calling a tool with no read mark',
      APP,
      'unmarked',
      'not_read_only',
      {
        kind: 'access_denied',
        actor: 'viewer',
        objectType: 'app',
        objectId: 'app-1/tracker/unmarked',
        outcome: 'rejected',
        reason: 'not_read_only',
        after: MASKED_ARGS,
      },
      [],
    ],
    [
      'an app calling a read tool the viewer may use',
      APP,
      'search',
      'result',
      {
        kind: 'app_tool_call',
        actor: 'viewer',
        objectType: 'app',
        objectId: 'app-1/tracker/search',
        outcome: 'success',
        after: MASKED_ARGS,
      },
      ['search'],
    ],
    [
      'a widget calling a read tool',
      WIDGET,
      'search',
      'result',
      {
        kind: 'mcp_app_tool_call',
        actor: 'viewer',
        objectType: 'tool',
        objectId: 'tracker/search',
        outcome: 'success',
      },
      ['search'],
    ],
  ])('%s', async (_, scope, tool, expected, audit, sent) => {
    const fixture = bridge();

    const answer = await fixture.apps.callTool(scope, { tool, args: ARGS });

    expect(answer.kind === 'refused' ? answer.reason : answer.kind).toBe(
      expected,
    );
    expect(fixture.audits).toEqual([audit]);
    expect(fixture.sent).toEqual(sent);
  });
});
