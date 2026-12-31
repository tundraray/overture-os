import { http, HttpResponse } from 'msw';

import type {
  LevelRole,
  LevelTool,
  McpServerView,
  McpToolView,
  RoleLevels,
  RoleSummary,
  ServerAccess,
  UserLevels,
} from '@overture-os/contracts';
import { catalogModel, fixtureId } from '@overture-os/contracts/testing';

import {
  adminUserDetail,
  adminUserPage,
  adminUserSummary,
  grant,
  mcpServerView,
  roleDetail,
  roleSummary,
} from '@/test/fixtures';
import { ANNA, BORIS } from '../testing/people';

export const USERS = [
  adminUserSummary({
    ...ANNA,
    roles: [{ id: fixtureId(100), name: 'SRE' }],
  }),
  adminUserSummary({
    ...BORIS,
    email: 'boris@corp.example',
    login: 'boris',
    lastSignInAt: null,
  }),
  adminUserSummary({
    id: fixtureId(3),
    name: 'Clara Young',
    email: 'clara@corp.example',
    status: 'disabled',
  }),
];

export const SUPER_ADMIN_ID = fixtureId(101);
export const EVERYONE_ID = fixtureId(102);
export const SRE_ID = fixtureId(100);
const SALES_ID = fixtureId(103);

const ROLES: RoleSummary[] = [
  roleSummary({
    id: SUPER_ADMIN_ID,
    name: 'Super administrator',
    builtinKind: 'super_admin',
    memberCount: 1,
    isAdmin: true,
  }),
  roleSummary({
    id: EVERYONE_ID,
    name: 'All users',
    builtinKind: 'everyone',
    memberCount: null,
  }),
  roleSummary({ id: SRE_ID, name: 'SRE', memberCount: 2, trainOwn: true }),
  roleSummary({ id: SALES_ID, name: 'Sales', memberCount: 0 }),
];

const MEMBERS = [ANNA, BORIS];

const tool = (
  name: string,
  title: string,
  readOnly: boolean,
  extra: Partial<McpToolView> = {},
): McpToolView => ({
  name,
  title,
  description: `${title} in the tracker.`,
  readOnly,
  enabled: true,
  isNew: false,
  serverReadOnly: readOnly,
  overridden: false,
  ...extra,
});

/** Tools of "jira": two groups, one not reviewed, one corrected by the admin and one off for everyone. */
export const JIRA_TOOLS: McpToolView[] = [
  tool('create_issue', 'Create a task', false, {
    description:
      'Creates a task in a project with its summary, description, priority, assignee, labels and links to other tasks, and answers with the key of the new task.',
  }),
  tool('update_issue', 'Update a task', false, { overridden: true }),
  tool('delete_issue', 'Delete a task', false, { enabled: false }),
  tool('add_worklog', 'Log time', false, {
    isNew: true,
    serverReadOnly: true,
  }),
  tool('list_issues', 'List tasks', true),
  tool('get_issue', 'Read a task', true),
];

const levelTools = (tools: readonly McpToolView[]): LevelTool[] =>
  tools.map(({ name, title, readOnly, enabled, isNew }) => ({
    name,
    title,
    readOnly,
    enabled,
    isNew,
  }));

/** The servers every level editor lists: two that work, one that is off and one that has not given its tools. */
const SERVERS = [
  {
    server: 'github',
    status: 'enabled' as const,
    tools: levelTools(JIRA_TOOLS),
  },
  {
    server: 'jira',
    status: 'enabled' as const,
    tools: levelTools(JIRA_TOOLS),
  },
  {
    server: 'linear',
    status: 'awaiting_admin_account' as const,
    tools: null,
  },
  {
    server: 'notion',
    status: 'disabled' as const,
    tools: levelTools(JIRA_TOOLS),
  },
];

/** A role's levels; "jira" is at "Selected" with a tool the server no longer has. */
const ROLE_LEVELS_OF_SRE: RoleLevels = {
  servers: SERVERS.map((server) => {
    if (server.server === 'github') {
      return { ...server, level: 'read', picked: [] };
    }

    if (server.server === 'jira') {
      return {
        ...server,
        level: 'pick',
        picked: ['create_issue', 'list_issues', 'old_search'],
      };
    }

    return { ...server, level: 'none', picked: [] };
  }),
};

const levelRole = (
  id: string,
  name: string,
  level: LevelRole['level'],
): LevelRole => ({
  id,
  name,
  builtinKind: name === 'All users' ? 'everyone' : null,
  level,
  picked: [],
});

export const USER_LEVELS_OF_ANNA: UserLevels = {
  superAdmin: false,
  servers: SERVERS.map((server) => {
    if (server.server === 'github') {
      return {
        ...server,
        personal: { level: 'none', marks: [] },
        roles: [
          levelRole(SRE_ID, 'SRE', 'all'),
          levelRole(EVERYONE_ID, 'All users', 'read'),
        ],
      };
    }

    if (server.server === 'jira') {
      return {
        ...server,
        personal: {
          level: 'pick',
          marks: [
            { tool: 'create_issue', effect: 'allow' },
            { tool: 'get_issue', effect: 'deny' },
            { tool: 'old_search', effect: 'allow' },
          ],
        },
        roles: [levelRole(EVERYONE_ID, 'All users', 'read')],
      };
    }

    return {
      ...server,
      personal: {
        level: server.server === 'notion' ? 'denied' : 'none',
        marks: [],
      },
      roles: [],
    };
  }),
};

const JIRA_ACCESS: ServerAccess = {
  server: 'jira',
  status: 'enabled',
  tools: levelTools(JIRA_TOOLS),
  roles: [
    { ...levelRole(EVERYONE_ID, 'All users', 'read'), memberCount: null },
    {
      ...levelRole(SRE_ID, 'SRE', 'pick'),
      picked: ['create_issue'],
      memberCount: 2,
    },
  ],
};

export const jira = (overrides: Partial<McpServerView> = {}) =>
  mcpServerView({
    name: 'jira',
    mode: 'shared',
    sharedTokenSet: true,
    tools: JIRA_TOOLS,
    ...overrides,
  });

export const SERVER_LIST = [
  mcpServerView({ name: 'github' }),
  jira(),
  mcpServerView({
    name: 'linear',
    tools: [],
    status: 'awaiting_admin_account',
  }),
  mcpServerView({ name: 'notion', mode: 'token', status: 'disabled' }),
];

export const GRANTS = [
  grant({ id: fixtureId(400), quotaUsd: 25 }),
  grant({
    id: fixtureId(401),
    target: {
      kind: 'model',
      model: 'anthropic/claude-haiku-4-5',
      modelName: 'Claude Haiku 4.5',
    },
  }),
];

export const PERSONAL_GRANTS = [
  GRANTS[0]!,
  grant({
    id: fixtureId(402),
    effect: 'deny',
    target: {
      kind: 'model',
      model: 'anthropic/claude-opus-4-5',
      modelName: 'Claude Opus 4.5',
    },
  }),
];

export const CATALOG = [
  catalogModel({ id: 'anthropic/claude-sonnet-4-5' }),
  catalogModel({
    id: 'anthropic/claude-haiku-4-5',
    name: 'Claude Haiku 4.5',
  }),
  catalogModel({ id: 'anthropic/claude-opus-4-5', name: 'Claude Opus 4.5' }),
];

export const anna = (overrides = {}) =>
  adminUserDetail({
    ...ANNA,
    roles: [{ id: SRE_ID, name: 'SRE' }],
    ...overrides,
  });

export const sre = (overrides = {}) =>
  roleDetail({
    id: SRE_ID,
    name: 'SRE',
    members: MEMBERS,
    trainOwn: true,
    ...overrides,
  });

/** The reads of the list of users. */
export const userListHandler = http.get('/api/admin/users', () =>
  HttpResponse.json(adminUserPage(USERS)),
);

export const rolesHandler = http.get('/api/admin/roles', () =>
  HttpResponse.json(ROLES),
);

/** The reads of a user's page with all its tabs. */
export const userPageHandlers = (
  user = anna(),
  levels: UserLevels = USER_LEVELS_OF_ANNA,
) => [
  rolesHandler,
  http.get('/api/admin/users/:id', () => HttpResponse.json(user)),
  http.get('/api/admin/users/:id/levels', () => HttpResponse.json(levels)),
  http.get('/api/admin/grants', () => HttpResponse.json(PERSONAL_GRANTS)),
];

/** The reads of a role's page with all its tabs. */
export const rolePageHandlers = (
  role = sre(),
  levels: RoleLevels = ROLE_LEVELS_OF_SRE,
) => [
  rolesHandler,
  http.get('/api/admin/roles/:id', () => HttpResponse.json(role)),
  http.get('/api/admin/roles/:id/levels', () => HttpResponse.json(levels)),
  http.get('/api/admin/grants', () => HttpResponse.json(GRANTS)),
];

/** The reads of a server's page with both tabs. */
export const serverPageHandlers = (
  server: McpServerView = jira(),
  access: ServerAccess = JIRA_ACCESS,
) => [
  rolesHandler,
  http.get('/api/admin/mcp-servers/:name', () => HttpResponse.json(server)),
  http.get('/api/admin/mcp-servers/:name/access', () =>
    HttpResponse.json(access),
  ),
];
