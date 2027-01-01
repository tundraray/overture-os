import { http, HttpResponse } from 'msw';

import type {
  AdminAction,
  LevelRole,
  LevelTool,
  McpServerView,
  McpToolView,
  RoleLevels,
  RoleSummary,
  ServerAccess,
  UserLevels,
} from '@overture-os/contracts';
import {
  agentContent,
  catalogModel,
  fixtureId,
  modelProviderView,
  recordSummary,
} from '@overture-os/contracts/testing';

import {
  adminUserDetail,
  adminUserPage,
  adminUserSummary,
  grant,
  mcpServerView,
  modelDefaults,
  providerSummary,
  providerView,
  recordDetail,
  roleDetail,
  roleSummary,
  signInSettings,
} from '@/test/fixtures';
import { MODEL, signedIn } from '../handlers';
import { hoursAgo } from '../testing/hours-ago';
import { ANNA, BORIS } from '../testing/people';

import {
  ASSISTANT,
  CLARA,
  CONTRACT_CHAT,
  DAVID,
  ELENA,
  FELIX,
  inCompany,
  MORNING_CHAT,
  RETURNS_AGENT,
} from './data';

const email = (name: string) =>
  `${name.split(' ')[0]!.toLowerCase()}@fernhill.example`;

// Roles

const role = (n: number, name: string, more: Partial<RoleSummary> = {}) =>
  roleSummary({ id: fixtureId(n), name, ...more });

const ADMINS = role(101, 'Super administrator', {
  builtinKind: 'super_admin',
  isAdmin: true,
  memberCount: 1,
});

const EVERYONE = role(100, 'All users', {
  builtinKind: 'everyone',
  memberCount: null,
});

export const OPERATIONS = role(103, 'Operations', {
  memberCount: 2,
  trainOwn: true,
});

const SUPPORT = role(102, 'Support', { memberCount: 4, managePlugins: true });

const ROLES = [
  ADMINS,
  EVERYONE,
  role(104, 'Finance', { memberCount: 2 }),
  OPERATIONS,
  role(105, 'Shop and marketing', { memberCount: 3 }),
  SUPPORT,
  role(106, 'Warehouse', { memberCount: 6 }),
];

const named = ({ id, name }: RoleSummary) => ({ id, name });

// Users

const user = (
  person: { id: string; name: string },
  roles: RoleSummary[],
  hours: number,
  more: Partial<Parameters<typeof adminUserSummary>[0]> = {},
) =>
  adminUserSummary({
    email: email(person.name),
    lastSignInAt: hoursAgo(hours),
    roles: roles.map(named),
    ...more,
    ...person,
  });

const [FINANCE, SHOP, WAREHOUSE] = [ROLES[2]!, ROLES[4]!, ROLES[6]!];

const ANNA_ROW = user(ANNA, [OPERATIONS], 0.2);

const USERS = [
  ANNA_ROW,
  user(BORIS, [SUPPORT], 0.6),
  user(CLARA, [FINANCE], 3),
  user(DAVID, [WAREHOUSE, OPERATIONS], 1),
  user(ELENA, [SHOP], 5),
  user(FELIX, [ADMINS], 0.1, { login: 'felix' }),
  user({ id: fixtureId(7), name: 'Grace Holt' }, [SUPPORT], 22),
  user({ id: fixtureId(8), name: 'Henry Cole' }, [WAREHOUSE], 30, {
    login: 'henry',
  }),
  user({ id: fixtureId(9), name: 'Iris Vale' }, [SHOP], 24 * 40, {
    status: 'disabled',
  }),
  user({ id: fixtureId(10), name: 'Jonas Reed' }, [], 0, {
    lastSignInAt: null,
  }),
];

// Servers

const tool = (
  name: string,
  title: string,
  description: string,
  readOnly = true,
  more: Partial<McpToolView> = {},
): McpToolView => ({
  name,
  title,
  description,
  readOnly,
  enabled: true,
  isNew: false,
  serverReadOnly: readOnly,
  overridden: false,
  ...more,
});

const HELPDESK_TOOLS = [
  tool(
    'search_tickets',
    'Search the letters',
    'Finds letters by words, product, customer and date.',
  ),
  tool('get_ticket', 'Read a letter', 'The letter with its whole thread.'),
  tool('list_queues', 'List the queues', 'The queues and who works in each.'),
  tool('add_note', 'Add a note', 'A note only colleagues see.', false),
  tool(
    'send_reply',
    'Send a reply',
    'Sends the answer to the customer.',
    false,
  ),
  tool(
    'merge_tickets',
    'Merge letters',
    'Joins letters of one customer into one.',
    false,
    { isNew: true },
  ),
  tool(
    'delete_ticket',
    'Delete a letter',
    'Removes the letter for good.',
    false,
    { enabled: false },
  ),
];

const ORDERS_TOOLS = [
  tool('search_orders', 'Search the orders', 'By number, customer or product.'),
  tool('search_returns', 'Search the returns', 'By model, reason and month.'),
  tool('sales_by_week', 'Sales by week', 'Sold bicycles by model and week.'),
  tool('refund_order', 'Refund an order', 'Sends the money back.', false),
];

const MAIL_TOOLS = [
  tool('send_letter', 'Send a letter', 'Sends from the user’s mailbox.', false),
];

const WAREHOUSE_TOOLS = [
  tool('list_stock', 'List the stock', 'What is in stock and on its way.'),
  tool(
    'read_quality_checks',
    'Read the quality checks',
    'The checks of one delivery.',
  ),
];

export const HELPDESK = mcpServerView({
  name: 'helpdesk',
  url: 'https://helpdesk.fernhill.example/mcp',
  note: 'Letters of customers. Search before you ask a colleague; never promise a refund in a reply.',
  tools: HELPDESK_TOOLS,
});

const SERVERS: McpServerView[] = [
  HELPDESK,
  mcpServerView({
    name: 'mail',
    url: 'https://mail.fernhill.example/mcp',
    tools: MAIL_TOOLS,
  }),
  mcpServerView({
    name: 'orders',
    url: 'https://orders.fernhill.example/mcp',
    mode: 'shared',
    sharedTokenSet: true,
    tools: ORDERS_TOOLS,
  }),
  mcpServerView({
    name: 'payroll',
    url: 'https://payroll.fernhill.example/mcp',
    status: 'awaiting_admin_account',
    tools: [],
  }),
  mcpServerView({
    name: 'warehouse',
    url: 'https://warehouse.fernhill.example/mcp',
    mode: 'shared',
    sharedTokenSet: true,
    tools: WAREHOUSE_TOOLS,
  }),
  mcpServerView({
    name: 'wiki',
    url: 'https://wiki.fernhill.example/mcp',
    mode: 'token',
    status: 'disabled',
  }),
];

const levelTools = (tools: McpToolView[]): LevelTool[] =>
  tools.map(({ name, title, readOnly, enabled, isNew }) => ({
    name,
    title,
    readOnly,
    enabled,
    isNew,
  }));

const levelServers = SERVERS.map(({ name, status, tools }) => ({
  server: name,
  status,
  tools: status === 'awaiting_admin_account' ? null : levelTools(tools),
}));

const roleLevel = (
  { id, name, builtinKind }: RoleSummary,
  level: LevelRole['level'],
  picked: string[] = [],
): LevelRole => ({
  id,
  name,
  builtinKind: builtinKind === 'everyone' ? 'everyone' : null,
  level,
  picked,
});

/** What each role gives on a server. */
const LEVELS: Record<string, LevelRole[]> = {
  helpdesk: [
    roleLevel(EVERYONE, 'read'),
    roleLevel(OPERATIONS, 'pick', ['search_tickets', 'get_ticket', 'add_note']),
    roleLevel(SUPPORT, 'all'),
  ],
  mail: [roleLevel(OPERATIONS, 'all')],
  orders: [roleLevel(EVERYONE, 'read'), roleLevel(OPERATIONS, 'read')],
  warehouse: [roleLevel(OPERATIONS, 'all')],
};

const OPERATIONS_LEVELS: RoleLevels = {
  servers: levelServers.map((server) => {
    const own = LEVELS[server.server]?.find(({ id }) => id === OPERATIONS.id);
    return {
      ...server,
      level: own?.level ?? 'none',
      picked: own?.picked ?? [],
    };
  }),
};

const ANNA_LEVELS: UserLevels = {
  superAdmin: false,
  servers: levelServers.map((server) => ({
    ...server,
    personal:
      server.server === 'orders'
        ? {
            level: 'pick',
            marks: [{ tool: 'refund_order', effect: 'allow' }],
          }
        : { level: 'none', marks: [] },
    roles: (LEVELS[server.server] ?? []).filter(({ id }) => id !== SUPPORT.id),
  })),
};

const MEMBER_COUNTS = new Map(ROLES.map((item) => [item.id, item.memberCount]));

const HELPDESK_ACCESS: ServerAccess = {
  server: HELPDESK.name,
  status: HELPDESK.status,
  tools: levelTools(HELPDESK_TOOLS),
  roles: LEVELS['helpdesk']!.map((level) => ({
    ...level,
    memberCount: MEMBER_COUNTS.get(level.id) ?? null,
  })),
};

// Models

const CATALOG = [
  catalogModel({
    id: MODEL,
    name: 'Claude Haiku 4.5',
    description: 'Fast, for everyday work',
    contextWindowTokens: 200_000,
    maxOutputTokens: 64_000,
    vision: true,
    pdfInput: true,
    main: true,
    prices: {
      inputUsdPerMTok: 1,
      outputUsdPerMTok: 5,
      cacheWriteUsdPerMTok: 1.25,
      cacheReadUsdPerMTok: 0.1,
    },
  }),
  catalogModel({
    id: 'anthropic/claude-sonnet-4-5',
    description: 'For long documents and hard questions',
    contextWindowTokens: 1_000_000,
    reasoningLevels: ['low', 'medium', 'high'],
  }),
  catalogModel({
    id: 'office/bge-m3',
    name: 'BGE M3',
    purpose: 'embedding',
    inputUsdPerMTok: 0.02,
    dimensions: 1024,
  }),
  catalogModel({
    id: 'office/qwen3-32b',
    name: 'Qwen3 32B',
    description: 'Runs in our own server room',
    contextWindowTokens: 128_000,
    prices: {
      inputUsdPerMTok: 0,
      outputUsdPerMTok: 0,
      cacheWriteUsdPerMTok: 0,
      cacheReadUsdPerMTok: 0,
    },
  }),
];

const MODEL_PROVIDERS = [
  modelProviderView({ catalogModels: 2 }),
  modelProviderView({
    name: 'office',
    kind: 'openai_compatible',
    baseUrl: 'http://models.fernhill.example:8000/v1',
    apiKeySet: false,
    apiKeyLast4: null,
    keyRequired: false,
    catalogModels: 2,
  }),
];

const GRANTS = [
  grant({
    id: fixtureId(1701),
    holder: { kind: 'role', ...named(OPERATIONS) },
    quotaUsd: 25,
  }),
  grant({
    id: fixtureId(1702),
    holder: { kind: 'role', ...named(OPERATIONS) },
    target: { kind: 'model', model: MODEL, modelName: 'Claude Haiku 4.5' },
  }),
];

// Library of the company

const company = { mine: false, author: null, canEdit: true, canDelete: true };

export const MEETING_NOTES = recordSummary({
  ...company,
  id: fixtureId(309),
  name: 'Meeting notes',
  description: 'Turns the notes of a meeting into decisions and tasks',
  version: 4,
  updatedAt: hoursAgo(50),
});

const SYSTEM_RECORDS = [
  MEETING_NOTES,
  recordSummary({
    ...company,
    id: fixtureId(311),
    kind: 'deep_agent',
    name: 'Research',
    description: 'Answers a question from many sources, with links',
    builtinKey: 'research',
    canDelete: false,
    updatedAt: hoursAgo(24 * 20),
  }),
  recordSummary({
    ...company,
    id: fixtureId(312),
    kind: 'skill',
    name: 'Letters in the name of the company',
    description: 'When a letter leaves the company',
    version: 7,
    updatedAt: hoursAgo(24 * 4),
  }),
  recordSummary({
    ...company,
    id: fixtureId(313),
    kind: 'skill',
    name: 'Product names',
    description: 'When you name a bicycle or a part',
    version: 2,
    updatedAt: hoursAgo(24 * 11),
  }),
];

const MEETING_NOTES_RECORD = recordDetail({
  ...MEETING_NOTES,
  content: agentContent({
    prompt: `You get the notes of a meeting.

1. List the decisions, one line each, with who decided.
2. List the tasks: what, who, by when. Mark a task without an owner.
3. Name the questions left open.

Use the names of people as they stand in the notes. Add nothing that was not said.`,
    servers: ['wiki'],
    maxTurns: 10,
  }),
});

// Sign-in

const PUBLIC_URL = 'https://overture.fernhill.example';

export const COMPANY_LOGIN = providerView({
  id: fixtureId(1801),
  name: 'Fernhill account',
  enabled: true,
  options: {
    issuer: 'https://login.fernhill.example',
    clientId: 'overture-os',
    clientSecretSet: true,
  },
  providerData: {
    redirectUri: `${PUBLIC_URL}/api/auth/oauth/${fixtureId(1801)}/callback`,
    scopes: 'openid email profile',
  },
});

const PROVIDERS = [
  providerSummary({
    id: COMPANY_LOGIN.id,
    name: COMPANY_LOGIN.name,
    enabled: true,
  }),
  providerSummary({ id: fixtureId(1802), type: 'google', name: 'Google' }),
];

// Actions

const action = (
  id: string,
  hours: number,
  person: { id: string; name: string },
  fields: Pick<AdminAction, 'agent' | 'tool' | 'server' | 'target'> &
    Partial<AdminAction>,
): AdminAction => ({
  id,
  at: hoursAgo(hours),
  user: { ...person, email: email(person.name) },
  conversation: { id: fixtureId(1900), kind: 'chat' },
  ground: { kind: 'card' },
  otherArgs: [],
  outcome: 'success',
  refusalReason: null,
  calls: [],
  ...fields,
});

const reply = (ticket: string): AdminAction['calls'][number] => ({
  tool: 'send_reply',
  server: 'helpdesk',
  target: [{ name: 'ticket', value: ticket }],
  otherArgs: [{ name: 'text', chars: 412 }],
  outcome: 'success',
  refusalReason: null,
});

const ACTIONS: AdminAction[] = [
  action('a1', 0.4, BORIS, {
    agent: 'Customer reply',
    tool: 'answer_waiting_customers',
    server: null,
    target: [],
    otherArgs: [{ name: 'model', chars: 7 }],
    calls: [reply('20418'), reply('20426'), reply('20431')],
  }),
  action('a2', 1.7, ANNA, {
    conversation: { id: ASSISTANT.threadId, kind: 'assistant' },
    agent: 'Chat',
    tool: 'send_letter',
    server: 'mail',
    target: [{ name: 'to', value: email(ELENA.name) }],
    otherArgs: [
      { name: 'subject', chars: 31 },
      { name: 'text', chars: 268 },
    ],
  }),
  action('a3', 4, ANNA, {
    conversation: { id: MORNING_CHAT.id, kind: 'chat' },
    agent: RETURNS_AGENT.name,
    ground: { kind: 'tracker_task' },
    tool: 'add_note',
    server: 'helpdesk',
    target: [{ name: 'ticket', value: '20426' }],
    otherArgs: [{ name: 'text', chars: 96 }],
  }),
  action('a4', 5, DAVID, {
    agent: 'Stock keeper',
    ground: { kind: 'conversation' },
    tool: 'refund_order',
    server: 'orders',
    target: [{ name: 'order', value: '20377' }],
    outcome: 'refused',
    refusalReason: 'no_access',
  }),
  action('a5', 23, ANNA, {
    conversation: { id: CONTRACT_CHAT.id, kind: 'chat' },
    agent: 'Chat',
    tool: 'send_letter',
    server: 'mail',
    target: [{ name: 'to', value: 'quality@ostrand-wheels.example' }],
    otherArgs: [
      { name: 'subject', chars: 27 },
      { name: 'text', chars: 412 },
    ],
  }),
];

/** The panel as Felix, who administers the company, sees it. */
export const panel = inCompany(
  signedIn({
    ...FELIX,
    email: email(FELIX.name),
    isAdmin: true,
    assistant: { threadId: ASSISTANT.threadId, name: null },
  }),
  http.get('/api/admin/users', () => HttpResponse.json(adminUserPage(USERS))),
  http.get('/api/admin/users/:id', () =>
    HttpResponse.json(adminUserDetail(ANNA_ROW)),
  ),
  http.get('/api/admin/users/:id/levels', () => HttpResponse.json(ANNA_LEVELS)),
  http.get('/api/admin/roles', () => HttpResponse.json(ROLES)),
  http.get('/api/admin/roles/:id', () =>
    HttpResponse.json(roleDetail({ ...OPERATIONS, members: [ANNA, DAVID] })),
  ),
  http.get('/api/admin/roles/:id/levels', () =>
    HttpResponse.json(OPERATIONS_LEVELS),
  ),
  http.get('/api/admin/grants', () => HttpResponse.json(GRANTS)),
  http.get('/api/admin/mcp-servers', () => HttpResponse.json(SERVERS)),
  http.get('/api/admin/mcp-servers/:name', () => HttpResponse.json(HELPDESK)),
  http.get('/api/admin/mcp-servers/:name/access', () =>
    HttpResponse.json(HELPDESK_ACCESS),
  ),
  http.get('/api/admin/models', () => HttpResponse.json(CATALOG)),
  http.get('/api/admin/model-providers', () =>
    HttpResponse.json(MODEL_PROVIDERS),
  ),
  http.get('/api/admin/model-defaults', () =>
    HttpResponse.json(
      modelDefaults({ chatModel: MODEL, embeddingModel: 'office/bge-m3' }),
    ),
  ),
  http.get('/api/admin/library/system', () =>
    HttpResponse.json(SYSTEM_RECORDS),
  ),
  http.get('/api/admin/library/settings', () =>
    HttpResponse.json({ defaultMaxTurns: 20, updatedAt: null }),
  ),
  http.get('/api/admin/library/:id', () =>
    HttpResponse.json(MEETING_NOTES_RECORD),
  ),
  http.get('/api/admin/instructions', () =>
    HttpResponse.json({
      text: `We are Fernhill Cycles: we build bicycles and sell them in our own web shop.

- Write to customers in their language, warm and short.
- Prices and dates come from the orders, never from memory.
- A refund over 500 is decided by Clara Young.
- Call the models Trail, City and Kids, with their number.`,
      updatedAt: hoursAgo(24 * 9),
    }),
  ),
  http.get('/api/admin/providers', () => HttpResponse.json(PROVIDERS)),
  http.get('/api/admin/providers/:id', () => HttpResponse.json(COMPANY_LOGIN)),
  http.get('/api/admin/settings/sign-in', () =>
    HttpResponse.json(signInSettings({ publicUrl: PUBLIC_URL })),
  ),
  http.get('/api/admin/actions', () =>
    HttpResponse.json({ actions: ACTIONS, nextCursor: null }),
  ),
);
