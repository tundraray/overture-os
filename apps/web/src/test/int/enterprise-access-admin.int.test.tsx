import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import {
  AccessErrorCode,
  CreateGrantBodySchema,
  CreateLocalUserBodySchema,
  CreateProviderBodySchema,
  IdentityErrorCode,
  McpErrorCode,
  RegisterMcpServerBodySchema,
  ResetPasswordBodySchema,
  SaveRoleLevelsBodySchema,
  SaveServerAccessBodySchema,
  SaveUserLevelsBodySchema,
  SetPersonalAdminBodySchema,
  UpdateGrantBodySchema,
  UpdateMcpServerBodySchema,
  UpdateMcpToolBodySchema,
  UpdateProviderBodySchema,
  UpdateRoleBodySchema,
  UpdateSignInSettingsBodySchema,
  type AdminUserDetail,
  type CatalogModel,
  type Grant,
  type LevelTool,
  type McpServerView,
  type McpToolView,
  type ProviderView,
  type RoleDetail,
  type RoleServerLevel,
  type ServerAccess,
  type UserServerLevel,
} from '@overture-os/contracts';
import {
  catalogModel,
  currentUser,
  fixtureId,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import {
  expectNowhere,
  logRecords,
  stubClipboard,
  trackRequests,
  type TrackedRequests,
} from '@/test/admin-support';
import {
  adminUserDetail,
  adminUserPage,
  adminUserSummary,
  deferred,
  grant,
  mcpServerSummary,
  mcpServerView,
  providerSummary,
  providerView,
  roleDetail,
  roleSummary,
  signInSettings,
} from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

vi.mock(
  '@/lib/logger',
  async () => (await import('@/test/admin-support')).loggerModule,
);

const API = 'http://api.test';
// Intl separates a Russian amount and its currency sign with U+00A0.

/** `/api/admin/*` requests as «METHOD path», in the order they started. */
const adminRequests = ({ requests }: TrackedRequests): string[] =>
  requests
    .filter((request) => request.path.startsWith('/api/admin/'))
    .map((request) => `${request.method} ${request.path}`);

/** Opens the user menu, reads its items (the mode radios aside) and closes it again. */
async function userMenuItems(user: UserEvent): Promise<string[]> {
  await user.click(screen.getByRole('button', { name: /^User menu/ }));
  const items = (await screen.findAllByRole('menuitem')).map(
    (item) => item.textContent,
  );
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  return items;
}

/** next/navigation is emulated: a link click must not make jsdom follow the href; the test sets the pathname. */
async function followLink(
  user: UserEvent,
  link: HTMLElement,
  setPathname: (pathname: string) => void,
): Promise<void> {
  const href = link.getAttribute('href');
  expect(href).not.toBeNull();
  link.addEventListener('click', (event) => event.preventDefault());
  await user.click(link);
  setPathname(href ?? '');
}

type Sent = { method: string; path: string; body: unknown };

const isAdminRequest = (path: string): boolean =>
  path.startsWith('/api/admin/');

/** The changes (every method but GET) sent to `/api/admin/*` from request number `from` on, with their JSON bodies. */
const changesSince = ({ requests }: TrackedRequests, from: number): Sent[] =>
  requests
    .slice(from)
    .filter(
      (request) => isAdminRequest(request.path) && request.method !== 'GET',
    )
    .map(({ method, path, body }) => ({ method, path, body }));

/** The `/api/admin/*` reads («path?search») started after the last change since request number `from`. */
function readsAfterChange(
  { requests }: TrackedRequests,
  from: number,
): string[] {
  const recent = requests.slice(from);
  const lastChange = recent.findLastIndex(
    (request) => isAdminRequest(request.path) && request.method !== 'GET',
  );
  return recent
    .slice(lastChange + 1)
    .filter(
      (request) => isAdminRequest(request.path) && request.method === 'GET',
    )
    .map((request) => `${request.path}${request.search}`);
}

/**
 * Invariant 4 and «exactly the confirmed request»: since `from` the page sent exactly `sent` (method, path and body
 * literally), and afterwards read `reread` again.
 */
async function expectSent(
  tracked: TrackedRequests,
  from: number,
  sent: Sent[],
  reread: string,
): Promise<void> {
  await waitFor(() => expect(changesSince(tracked, from)).toEqual(sent));
  await waitFor(() =>
    expect(readsAfterChange(tracked, from)).toContain(reread),
  );
}

const apiError = (
  status: number,
  errorCode: string,
  message: string,
  reason?: string,
): Response =>
  HttpResponse.json(
    {
      statusCode: status,
      message,
      errorCode,
      ...(reason === undefined ? {} : { reason }),
    },
    { status },
  );

/** A contract schema, as far as the fake backends use it. */
type BodySchema<Body> = {
  safeParse: (
    value: unknown,
  ) => { success: true; data: Body } | { success: false };
};

/**
 * A change's body read as the API reads it, with the contract's own schema: a body of another shape is answered
 * `400 VALIDATION_FAILED`, so the row that sent it fails instead of the fake taking whatever came.
 */
async function withBody<Body>(
  request: Request,
  schema: BodySchema<Body>,
  answer: (body: Body) => Response,
): Promise<Response> {
  const body = schema.safeParse(await request.json());
  return body.success
    ? answer(body.data)
    : apiError(
        400,
        'VALIDATION_FAILED',
        'Request body does not match the contract',
      );
}

const ANYA = fixtureId(2);
const BORIS = fixtureId(3);
const BUILTIN_ROLE = fixtureId(10);
const SRE = fixtureId(100);
const DUTY = fixtureId(101);
const SONNET = 'anthropic/claude-sonnet-4-5';

/** A server's tools as a level tab reads them; `null` while it waits for the administrator's account. */
const levelTools = (view: McpServerView): LevelTool[] | null =>
  view.status === 'awaiting_admin_account'
    ? null
    : view.tools.map(({ name, title, readOnly, enabled, isNew }) => ({
        name,
        title,
        readOnly,
        enabled,
        isNew,
      }));

/** GET /api/admin/mcp-servers/:name/access of a server: its tools as a level tab reads them and the roles with access. */
const serverAccess = (
  view: McpServerView,
  roles: ServerAccess['roles'],
): ServerAccess => ({
  server: view.name,
  status: view.status,
  tools: levelTools(view),
  roles,
});

const roleRef = (role: RoleDetail): { id: string; name: string } => ({
  id: role.id,
  name: role.name,
});

/**
 * The admin API as an in-memory store behind MSW: every change answers from the store and every read returns
 * the store, so what the screen shows after a change can only come from its new read. A refusal or a held answer
 * is put in front of a route for one request with `server.use(..., { once: true })`.
 */
function adminBackend() {
  const sre = roleDetail({ id: SRE, name: 'SRE' });
  const duty = roleDetail({ id: DUTY, name: 'On-call' });
  const builtin = roleDetail({
    id: BUILTIN_ROLE,
    name: 'Super administrator',
    isAdmin: true,
    builtinKind: 'super_admin',
  });
  // The registry as a role's level tab reads it: `jira` has no tool list yet, `sentry` has two tools.
  const registryLevels = (): RoleServerLevel[] => [
    {
      server: 'jira',
      status: 'awaiting_admin_account',
      tools: null,
      level: 'none',
      picked: [],
    },
    {
      server: 'sentry',
      status: 'enabled',
      tools: [],
      level: 'none',
      picked: [],
    },
  ];
  const store = {
    /** A role's levels by its id; a role not here reads `registryLevels()`. */
    levels: new Map<string, RoleServerLevel[]>(),
    /** The tools of `sentry` with their settings; a PATCH of a tool changes them. */
    sentryTools: mcpServerView({ name: 'sentry' }).tools,
    /** The roles with access to `sentry`. */
    sentryAccess: [] as ServerAccess['roles'],
    /** Personal levels by «<user id>/<server>»; a pair not here is `none`. */
    personal: new Map<string, UserServerLevel['personal']>(),
    users: [
      adminUserDetail({
        id: ANYA,
        name: 'Anna Smith',
        email: 'anya@corp.example',
        roles: [roleRef(sre), roleRef(duty)],
      }),
    ] as AdminUserDetail[],
    // The server's order: by name.
    roles: [sre, duty, builtin] as RoleDetail[],
    grants: [] as Grant[],
    models: [
      catalogModel({ id: SONNET, name: 'Claude Sonnet 4.5' }),
    ] as CatalogModel[],
  };
  let nextGrant = 300;

  const user = (id: unknown) => store.users.find((entry) => entry.id === id);
  const role = (id: unknown) => store.roles.find((entry) => entry.id === id);
  const userNotFound = () =>
    apiError(404, IdentityErrorCode.USER_NOT_FOUND, 'User not found');
  const roleNotFound = () =>
    apiError(404, IdentityErrorCode.ROLE_NOT_FOUND, 'Role not found');
  // The summary schemas drop the detail's extra fields (`adminRight`, `members`).
  const summaryOf = (detail: AdminUserDetail) => adminUserSummary(detail);
  const modelName = (id: string): string =>
    store.models.find((model) => model.id === id)?.name ?? '';
  const levelsOf = (id: string): RoleServerLevel[] =>
    store.levels.get(id) ?? registryLevels();
  // The registry: `jira` still waits for the administrator's account, so it has no tools.
  const serverOf = (name: unknown): McpServerView =>
    name === 'jira'
      ? mcpServerView({
          name: 'jira',
          status: 'awaiting_admin_account',
          tools: [],
        })
      : mcpServerView({ name: 'sentry', tools: store.sentryTools });
  // A user's levels: his personal level on each server and the levels of his roles there that are not `none`.
  const userServers = (id: string): UserServerLevel[] =>
    ['jira', 'sentry'].map((name) => {
      const view = serverOf(name);
      return {
        server: name,
        status: view.status,
        tools: levelTools(view),
        personal: store.personal.get(`${id}/${name}`) ?? {
          level: 'none',
          marks: [],
        },
        roles: (user(id)?.roles ?? []).flatMap((ref) => {
          const held = role(ref.id);
          const row = levelsOf(ref.id).find((entry) => entry.server === name);
          return held === undefined || row === undefined || row.level === 'none'
            ? []
            : [
                {
                  id: held.id,
                  name: held.name,
                  builtinKind: held.builtinKind,
                  level: row.level,
                  picked: row.picked,
                },
              ];
        }),
      };
    });
  const withMemberCounts = (entry: RoleDetail): RoleDetail => {
    const members = store.users
      .filter((member) => member.roles.some((held) => held.id === entry.id))
      .map(({ id, name, email }) => ({ id, name, email }));
    return roleDetail({ ...entry, memberCount: members.length, members });
  };

  const handlers = [
    threadListHandler(() => HttpResponse.json(threadList([]))),
    // Users
    http.get(`${API}/api/admin/users`, () =>
      HttpResponse.json(adminUserPage(store.users.map(summaryOf))),
    ),
    http.post(`${API}/api/admin/users`, ({ request }) =>
      withBody(request, CreateLocalUserBodySchema, (body) => {
        const created = adminUserDetail({
          id: BORIS,
          login: body.login,
          name: body.name,
          email: body.email,
          lastSignInAt: null,
        });
        store.users.push(created);
        return HttpResponse.json(summaryOf(created), { status: 201 });
      }),
    ),
    http.get(`${API}/api/admin/users/:id`, ({ params }) => {
      const found = user(params.id);
      return found === undefined ? userNotFound() : HttpResponse.json(found);
    }),
    // Personal levels: the save replaces the named servers' levels and answers every server.
    http.get(`${API}/api/admin/users/:id/levels`, ({ params }) =>
      user(params.id) === undefined
        ? userNotFound()
        : HttpResponse.json({
            superAdmin: false,
            servers: userServers(String(params.id)),
          }),
    ),
    http.put(`${API}/api/admin/users/:id/levels`, ({ params, request }) =>
      withBody(request, SaveUserLevelsBodySchema, (body) => {
        const id = String(params.id);
        if (user(id) === undefined) return userNotFound();
        for (const { server: name, level, marks } of body.servers)
          store.personal.set(`${id}/${name}`, { level, marks });
        return HttpResponse.json({
          superAdmin: false,
          servers: userServers(id),
        });
      }),
    ),
    http.put(`${API}/api/admin/users/:id/password`, ({ params, request }) =>
      withBody(request, ResetPasswordBodySchema, () =>
        user(params.id) === undefined
          ? userNotFound()
          : new HttpResponse(null, { status: 204 }),
      ),
    ),
    http.post(`${API}/api/admin/users/:id/:action`, ({ params }) => {
      const found = user(params.id);
      if (found === undefined) return userNotFound();
      found.status = params.action === 'block' ? 'disabled' : 'active';
      return HttpResponse.json(summaryOf(found));
    }),
    http.put(`${API}/api/admin/users/:id/admin`, ({ params, request }) =>
      withBody(request, SetPersonalAdminBodySchema, ({ enabled }) => {
        const found = user(params.id);
        if (found === undefined) return userNotFound();
        found.adminRight = { ...found.adminRight, personal: enabled };
        return HttpResponse.json(found);
      }),
    ),
    http.put(`${API}/api/admin/users/:id/roles/:roleId`, ({ params }) => {
      const found = user(params.id);
      const assigned = role(params.roleId);
      if (found === undefined) return userNotFound();
      if (assigned === undefined) return roleNotFound();
      found.roles = [...found.roles, roleRef(assigned)];
      return HttpResponse.json(found);
    }),
    http.delete(`${API}/api/admin/users/:id/roles/:roleId`, ({ params }) => {
      const found = user(params.id);
      if (found === undefined) return userNotFound();
      found.roles = found.roles.filter((held) => held.id !== params.roleId);
      return HttpResponse.json(found);
    }),
    // Roles
    http.get(`${API}/api/admin/roles`, () =>
      HttpResponse.json(
        store.roles.map((entry) => roleSummary(withMemberCounts(entry))),
      ),
    ),
    http.get(`${API}/api/admin/roles/:id`, ({ params }) => {
      const found = role(params.id);
      return found === undefined
        ? roleNotFound()
        : HttpResponse.json(withMemberCounts(found));
    }),
    http.patch(`${API}/api/admin/roles/:id`, ({ params, request }) =>
      withBody(request, UpdateRoleBodySchema, (body) => {
        const found = role(params.id);
        if (found === undefined) return roleNotFound();
        Object.assign(found, body);
        return HttpResponse.json(withMemberCounts(found));
      }),
    ),
    http.delete(`${API}/api/admin/roles/:id`, ({ params }) => {
      if (role(params.id) === undefined) return roleNotFound();
      store.roles = store.roles.filter((entry) => entry.id !== params.id);
      for (const member of store.users)
        member.roles = member.roles.filter((held) => held.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
    // Levels of a role: the save replaces the named servers' rows and answers every server.
    http.get(`${API}/api/admin/roles/:id/levels`, ({ params }) =>
      role(params.id) === undefined
        ? roleNotFound()
        : HttpResponse.json({ servers: levelsOf(String(params.id)) }),
    ),
    http.put(`${API}/api/admin/roles/:id/levels`, ({ params, request }) =>
      withBody(request, SaveRoleLevelsBodySchema, (body) => {
        const id = String(params.id);
        if (role(id) === undefined) return roleNotFound();
        const servers = levelsOf(id).map((row) => {
          const saved = body.servers.find(
            (entry) => entry.server === row.server,
          );
          return saved === undefined
            ? row
            : { ...row, level: saved.level, picked: saved.picked };
        });
        store.levels.set(id, servers);
        return HttpResponse.json({ servers });
      }),
    ),
    // Rights
    http.get(`${API}/api/admin/grants`, ({ request }) => {
      const search = new URL(request.url).searchParams;
      const holderId = search.get('roleId') ?? search.get('userId');
      return HttpResponse.json(
        store.grants.filter((entry) => entry.holder.id === holderId),
      );
    }),
    http.post(`${API}/api/admin/grants`, ({ request }) =>
      withBody(request, CreateGrantBodySchema, (body) => {
        const holderRole = role(body.roleId);
        const target = {
          ...body.target,
          modelName: modelName(body.target.model),
        };
        const created = grant({
          id: fixtureId((nextGrant += 1)),
          holder:
            holderRole === undefined
              ? { kind: 'user', id: body.userId ?? '' }
              : { kind: 'role', ...roleRef(holderRole) },
          effect: body.effect,
          target,
          quotaUsd: body.quotaUsd ?? null,
        });
        store.grants.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    ),
    http.patch(`${API}/api/admin/grants/:id`, ({ params, request }) =>
      withBody(request, UpdateGrantBodySchema, ({ quotaUsd }) => {
        const found = store.grants.find((entry) => entry.id === params.id);
        if (found === undefined)
          return apiError(
            404,
            AccessErrorCode.GRANT_NOT_FOUND,
            'Grant not found',
          );
        found.quotaUsd = quotaUsd;
        return HttpResponse.json(found);
      }),
    ),
    http.delete(`${API}/api/admin/grants/:id`, ({ params }) => {
      store.grants = store.grants.filter((entry) => entry.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
    http.get(`${API}/api/admin/mcp-servers`, () =>
      HttpResponse.json([
        mcpServerSummary({
          name: 'jira',
          status: 'awaiting_admin_account',
          toolCount: 0,
        }),
        mcpServerSummary({ name: 'sentry', toolCount: 2 }),
      ]),
    ),
    http.get(`${API}/api/admin/mcp-servers/:name`, ({ params }) =>
      HttpResponse.json(serverOf(params.name)),
    ),
    // A tool's settings: `readOnly: null` returns the class to the server's mark (access-levels «Tool settings»).
    http.patch(
      `${API}/api/admin/mcp-servers/:name/tools/:tool`,
      ({ params, request }) =>
        withBody(request, UpdateMcpToolBodySchema, (body) => {
          const found = store.sentryTools.find(
            (entry) => entry.name === params.tool,
          );
          if (found === undefined)
            return apiError(404, 'MCP_TOOL_NOT_FOUND', 'Tool not found');
          const mark = found.serverReadOnly === true;
          const updated: McpToolView = {
            ...found,
            enabled: body.enabled ?? found.enabled,
            ...(body.readOnly === undefined
              ? {}
              : {
                  readOnly: body.readOnly ?? mark,
                  overridden: body.readOnly !== null,
                }),
          };
          store.sentryTools = store.sentryTools.map((entry) =>
            entry.name === updated.name ? updated : entry,
          );
          return HttpResponse.json(updated);
        }),
    ),
    // Access of roles to a server: the save replaces the named roles' levels and answers the roles with access.
    http.get(`${API}/api/admin/mcp-servers/:name/access`, ({ params }) =>
      HttpResponse.json(
        serverAccess(
          serverOf(params.name),
          params.name === 'sentry' ? store.sentryAccess : [],
        ),
      ),
    ),
    http.put(`${API}/api/admin/mcp-servers/:name/access`, ({ request }) =>
      withBody(request, SaveServerAccessBodySchema, (body) => {
        const named = new Set(body.roles.map((entry) => entry.roleId));
        store.sentryAccess = [
          ...store.sentryAccess.filter((entry) => !named.has(entry.id)),
          ...body.roles.flatMap(({ roleId, level, picked }) => {
            const held = role(roleId);
            return held === undefined || level === 'none'
              ? []
              : [
                  {
                    id: held.id,
                    name: held.name,
                    builtinKind: held.builtinKind,
                    memberCount: withMemberCounts(held).memberCount,
                    level,
                    picked,
                  },
                ];
          }),
        ];
        return HttpResponse.json(
          serverAccess(serverOf('sentry'), store.sentryAccess),
        );
      }),
    ),
    // Models
    http.get(`${API}/api/admin/models`, () => HttpResponse.json(store.models)),
  ];

  return { store, handlers };
}

/** Opens a drop-down field of a form and returns its options as their text («list_issues reads already there»). */
async function openSelect(
  user: UserEvent,
  scope: HTMLElement,
  label: string,
): Promise<HTMLElement[]> {
  await user.click(within(scope).getByRole('combobox', { name: label }));
  return screen.findAllByRole('option');
}

/** Chooses the option whose text starts with `option` in a drop-down field of a form. */
async function chooseOption(
  user: UserEvent,
  scope: HTMLElement,
  label: string,
  option: string,
): Promise<void> {
  const options = await openSelect(user, scope, label);
  const chosen = options.find(
    (candidate) => candidate.textContent?.startsWith(option) === true,
  );
  if (chosen === undefined) throw new Error(`«${label}» offers no «${option}»`);
  await user.click(chosen);
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
}

/** The cells of the table row whose first cell holds `text`, as their text. */
function rowCells(table: HTMLElement, text: string): string[] {
  const row = within(table)
    .getAllByRole('row')
    .find(
      (candidate) =>
        candidate.querySelector('td')?.textContent?.includes(text) === true,
    );
  if (row === undefined) throw new Error(`no row with «${text}»`);
  return Array.from(
    row.querySelectorAll('td'),
    (cell) => cell.textContent ?? '',
  );
}

const OKTA = fixtureId(400);
const GOOGLE = fixtureId(401);
/** Where the tab goes to connect the administrator's own account: a page address, never a `fetch`. */
const connectAddress = (server: string): string =>
  `/api/admin/mcp-servers/${server}/connect`;
/** The tools of `sentry` after the refresh: `update_issue` is gone, `create_issue` is new. */
const REFRESHED_TOOLS: McpToolView[] = [
  {
    name: 'create_issue',
    title: 'Create issue',
    description: 'Creates an issue',
    readOnly: false,
    enabled: true,
    isNew: true,
    serverReadOnly: false,
    overridden: false,
  },
  {
    name: 'list_issues',
    title: 'List issues',
    description: 'Lists issues',
    readOnly: true,
    enabled: true,
    isNew: false,
    serverReadOnly: true,
    overridden: false,
  },
];

/**
 * Providers, sign-in settings and the MCP registry as an in-memory store behind MSW, like `adminBackend`: a
 * secret or a token sent in a change is kept only as «set», never answered back.
 */
function signInBackend() {
  const store = {
    providers: [] as ProviderView[],
    settings: signInSettings({ publicUrl: null }),
    // `jira` still waits for the administrator's account.
    servers: [
      mcpServerView({
        name: 'jira',
        status: 'awaiting_admin_account',
        tools: [],
      }),
    ] as McpServerView[],
  };
  let nextProvider = 400;
  let settingsSaves = 0;

  const provider = (id: unknown) =>
    store.providers.find((entry) => entry.id === id);
  const registered = (name: unknown) =>
    store.servers.find((entry) => entry.name === name);
  const providerNotFound = () =>
    apiError(404, IdentityErrorCode.PROVIDER_NOT_FOUND, 'Provider not found');
  const serverNotFound = () =>
    apiError(404, McpErrorCode.MCP_SERVER_NOT_FOUND, 'Server not found');

  const handlers = [
    threadListHandler(() => HttpResponse.json(threadList([]))),
    // Providers
    http.get(`${API}/api/admin/providers`, () =>
      HttpResponse.json(
        store.providers.map(({ id, type, name, enabled }) =>
          providerSummary({ id, type, name, enabled }),
        ),
      ),
    ),
    http.post(`${API}/api/admin/providers`, ({ request }) =>
      withBody(request, CreateProviderBodySchema, ({ type, name }) => {
        const created = providerView({
          id: fixtureId(nextProvider),
          type: type === 'google' ? 'google' : 'oidc',
          name,
        });
        nextProvider += 1;
        store.providers.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    ),
    http.get(`${API}/api/admin/providers/:id`, ({ params }) => {
      const found = provider(params.id);
      return found === undefined
        ? providerNotFound()
        : HttpResponse.json(found);
    }),
    http.patch(`${API}/api/admin/providers/:id`, ({ params, request }) =>
      withBody(
        request,
        UpdateProviderBodySchema,
        ({ name, enabled, options }) => {
          const found = provider(params.id);
          if (found === undefined) return providerNotFound();
          if (name !== undefined) found.name = name;
          if (enabled !== undefined) found.enabled = enabled;
          if (options?.issuer !== undefined)
            found.options.issuer = options.issuer;
          if (options?.clientId !== undefined)
            found.options.clientId = options.clientId;
          if (options?.clientSecret !== undefined)
            found.options.clientSecretSet = true;
          return HttpResponse.json(found);
        },
      ),
    ),
    // Sign-in settings: every save moves `updatedAt`, as the API does
    http.get(`${API}/api/admin/settings/sign-in`, () =>
      HttpResponse.json(store.settings),
    ),
    http.put(`${API}/api/admin/settings/sign-in`, ({ request }) =>
      withBody(request, UpdateSignInSettingsBodySchema, (body) => {
        settingsSaves += 1;
        store.settings = signInSettings({
          ...body,
          updatedAt: `2026-11-16T10:0${settingsSaves}:00.000Z`,
        });
        return HttpResponse.json(store.settings);
      }),
    ),
    // MCP servers
    http.get(`${API}/api/admin/mcp-servers`, () =>
      HttpResponse.json(
        store.servers.map(({ name, url, mode, status, toolCount }) =>
          mcpServerSummary({ name, url, mode, status, toolCount }),
        ),
      ),
    ),
    http.post(`${API}/api/admin/mcp-servers`, ({ request }) =>
      withBody(request, RegisterMcpServerBodySchema, ({ name, url, mode }) => {
        const created =
          mode === 'oauth'
            ? mcpServerView({
                name,
                url,
                mode,
                status: 'awaiting_admin_account',
                tools: [],
              })
            : mcpServerView({
                name,
                url,
                mode,
                status: 'enabled',
                sharedTokenSet: true,
              });
        store.servers.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    ),
    http.get(`${API}/api/admin/mcp-servers/:name`, ({ params }) => {
      const found = registered(params.name);
      return found === undefined ? serverNotFound() : HttpResponse.json(found);
    }),
    http.patch(`${API}/api/admin/mcp-servers/:name`, ({ params, request }) =>
      withBody(
        request,
        UpdateMcpServerBodySchema,
        ({ enabled, sharedToken }) => {
          const found = registered(params.name);
          if (found === undefined) return serverNotFound();
          if (enabled !== undefined)
            found.status = enabled ? 'enabled' : 'disabled';
          if (sharedToken !== undefined) found.sharedTokenSet = true;
          return HttpResponse.json(found);
        },
      ),
    ),
    http.post(
      `${API}/api/admin/mcp-servers/:name/tools/refresh`,
      ({ params }) => {
        const found = registered(params.name);
        if (found === undefined) return serverNotFound();
        const before = found.tools.map((tool) => tool.name);
        found.tools = REFRESHED_TOOLS;
        found.toolCount = REFRESHED_TOOLS.length;
        const after = REFRESHED_TOOLS.map((tool) => tool.name);
        return HttpResponse.json({
          server: found,
          added: after.filter((name) => !before.includes(name)),
          removed: before.filter((name) => !after.includes(name)),
        });
      },
    ),
    // «Mark as reviewed»: the new marks go and each tool takes the server's own mark again.
    http.post(
      `${API}/api/admin/mcp-servers/:name/tools/reviewed`,
      ({ params }) => {
        const found = registered(params.name);
        if (found === undefined) return serverNotFound();
        found.tools = found.tools.map((tool) => ({
          ...tool,
          isNew: false,
          readOnly: tool.overridden
            ? tool.readOnly
            : tool.serverReadOnly === true,
        }));
        return HttpResponse.json(found);
      },
    ),
    // The registration form shows the return address the API builds for the typed name, registered or not.
    http.get(`${API}/api/admin/mcp-servers/:name/callback-url`, ({ params }) =>
      HttpResponse.json({
        url: `https://overture-os.corp.example/api/mcp/oauth/callback/${String(params.name)}`,
      }),
    ),
    // The server page reads «Access» with the role list on open: no role has access here.
    http.get(`${API}/api/admin/mcp-servers/:name/access`, ({ params }) => {
      const found = registered(params.name);
      return found === undefined
        ? serverNotFound()
        : HttpResponse.json(serverAccess(found, []));
    }),
    http.get(`${API}/api/admin/roles`, () => HttpResponse.json([])),
    http.delete(`${API}/api/admin/mcp-servers/:name`, ({ params }) => {
      if (registered(params.name) === undefined) return serverNotFound();
      store.servers = store.servers.filter(
        (entry) => entry.name !== params.name,
      );
      return new HttpResponse(null, { status: 204 });
    }),
  ];

  return { store, handlers };
}

/** each open group's name and the technical names of the tools it shows («Change: sentry: update_issue»). */
function toolGroups(server: string): string[] {
  const region = screen.getByRole('region', { name: `Tools of ${server}` });
  return within(region)
    .getAllByRole('list')
    .map(
      (list) =>
        `${list.getAttribute('aria-label')}: ${within(list)
          .getAllByRole('listitem')
          .map((item) => item.dataset.tool)
          .join(', ')}`,
    );
}

/** The rows of a table below its header row, as their text. */
const bodyRows = (table: HTMLElement): string[] =>
  within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.textContent ?? '');

describe('enterprise-access / admin - web integration (jsdom + MSW)', () => {
  it('INT-1 / UC-1 / UC-E1 / UC-E2: a non-administrator gets «No access» and sends no panel request; an administrator gets the panel with its sections; a 403 ADMIN_REQUIRED turns the open panel into «No access» in place', async () => {
    // Arrange: the conversation list both users have, the panel's reads and the refused «Create role»
    let threadReads = 0;
    server.use(
      threadListHandler(() => {
        threadReads += 1;
        return HttpResponse.json(
          threadList([threadSummary({ id: 'a', title: 'Release plan' })]),
        );
      }),
      http.get(`${API}/api/admin/users`, () =>
        HttpResponse.json(
          adminUserPage([
            adminUserSummary({
              id: fixtureId(2),
              name: 'Bob Kim',
              email: 'boris@corp.example',
            }),
          ]),
        ),
      ),
      http.get(`${API}/api/admin/roles`, () =>
        HttpResponse.json([
          roleSummary({
            id: fixtureId(10),
            name: 'Super administrator',
            isAdmin: true,
            builtinKind: 'super_admin',
            memberCount: 1,
          }),
          roleSummary({ id: fixtureId(100), name: 'SRE' }),
        ]),
      ),
      http.post(`${API}/api/admin/roles`, () =>
        HttpResponse.json(
          {
            statusCode: 403,
            message: 'Administrator right required',
            errorCode: IdentityErrorCode.ADMIN_REQUIRED,
          },
          { status: 403 },
        ),
      ),
    );
    const user = userEvent.setup({ delay: null });

    // Row 1 - not an administrator opens `/admin/roles`; `GET /api/auth/me` is held
    const userMe = deferred();
    server.use(
      http.get(`${API}/api/auth/me`, async () => {
        await userMe.promise;
        return HttpResponse.json(currentUser({ isAdmin: false }));
      }),
    );
    const userRequests = trackRequests(server);
    const userView = renderWithRuntime({ pathname: '/admin/roles' });

    // Assert (row 1, «permission not yet known»): the table's Loading named «Roles», eight skeleton rows in place of the sections
    expect(
      await screen.findByRole('status', { name: 'Roles' }),
    ).toBeInTheDocument();
    const unknownNav = screen.getByRole('navigation', { name: 'Admin panel' });
    expect(
      unknownNav.querySelectorAll('[data-slot="sidebar-menu-skeleton"]'),
    ).toHaveLength(9);
    expect(
      within(unknownNav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Back to chat']);
    await waitFor(() =>
      expect(userRequests.requests.map((request) => request.path)).toContain(
        '/api/auth/me',
      ),
    );
    expect(userRequests.adminCount()).toBe(0);

    // Act (row 1): `me` answers «not an administrator»
    userMe.resolve();

    // Assert (row 1): «No access» with «Go to chat», the ordinary sidebar with the conversations, no panel item in the menu
    expect(
      await screen.findByRole('heading', { level: 1, name: 'No access' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'The admin panel is open only to Overture OS administrators.',
      ),
    ).toBeInTheDocument();
    const toChat = screen.getByRole('link', { name: 'Go to chat' });
    expect(toChat).toHaveAttribute('href', '/');
    expect(screen.queryByRole('status', { name: 'Roles' })).toBeNull();
    expect(
      screen.queryByRole('navigation', { name: 'Admin panel' }),
    ).toBeNull();
    const userHistory = screen.getByRole('navigation', {
      name: 'Chat history',
    });
    expect(
      await within(userHistory).findByRole('link', {
        name: 'Release plan',
      }),
    ).toHaveAttribute('href', '/chat/a');
    expect(screen.getByRole('link', { name: 'Library' })).toBeInTheDocument();
    expect(await userMenuItems(user)).toEqual([
      'My access',
      'Theme: Graphite',
      'Keyboard shortcuts',
      'Sign out',
    ]);

    // Act (row 1): «Go to chat»
    await followLink(user, toChat, userView.setPathname);

    // Assert (row 1): the chat opens in place - no reload of the tab, no second read of the list - and no panel request was ever sent
    await waitFor(() => expect(document.title).toBe('New chat — Overture OS'));
    expect(
      within(
        screen.getByRole('navigation', { name: 'Chat history' }),
      ).getByRole('link', { name: 'Release plan' }),
    ).toBeInTheDocument();
    expect(threadReads).toBe(1);
    expect(userView.assign).not.toHaveBeenCalled();
    expect(userRequests.adminCount()).toBe(0);
    userView.unmount();

    // Row 2 - an administrator on `/` chooses «Admin panel» in the rail; `me` is held to mark when it answered
    threadReads = 0;
    const adminMe = deferred();
    let meAnsweredAfter = -1;
    server.use(
      http.get(`${API}/api/auth/me`, async () => {
        await adminMe.promise;
        meAnsweredAfter = administrator.requests.length;
        return HttpResponse.json(
          currentUser({
            isAdmin: true,
            name: 'Greg Peters',
            email: 'igor@corp.example',
          }),
        );
      }),
    );
    const administrator = trackRequests(server);
    const adminView = renderWithRuntime({ pathname: '/' });
    await waitFor(() =>
      expect(administrator.requests.map((request) => request.path)).toContain(
        '/api/auth/me',
      ),
    );
    adminMe.resolve();

    // Act (row 2)
    await followLink(
      user,
      await within(
        screen.getByRole('navigation', { name: 'Sections' }),
      ).findByRole('link', { name: 'Admin panel' }),
      adminView.setPathname,
    );

    // Assert (row 2): «Users» with its h1 focused and its tab title; «Back to chat», «Admin panel» and exactly the sections
    const usersTitle = await screen.findByRole('heading', {
      level: 1,
      name: 'Users',
    });
    await waitFor(() => expect(usersTitle).toHaveFocus());
    await waitFor(() =>
      expect(document.title).toBe('Users — Admin panel — Overture OS'),
    );
    const panelNav = screen.getByRole('navigation', { name: 'Admin panel' });
    expect(within(panelNav).getByText('Admin panel')).toBeInTheDocument();
    expect(
      within(panelNav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      'Back to chat',
      'Users',
      'Roles',
      'Sign-in',
      'MCP servers',
      'Models',
      'Library',
      'Agent instructions',
      'Appearance',
      'External actions',
    ]);
    expect(
      within(panelNav).getByRole('link', { name: 'Users' }),
    ).toHaveAttribute('aria-current', 'page');
    expect(
      screen.queryByRole('navigation', { name: 'Chat history' }),
    ).toBeNull();
    expect(await screen.findByText('Bob Kim')).toBeInTheDocument();
    // The first panel request is the users' list, and it started only after `me` had answered.
    expect(adminRequests(administrator)).toEqual(['GET /api/admin/users']);
    expect(meAnsweredAfter).toBeGreaterThan(0);
    expect(
      administrator.requests.findIndex(
        (request) => request.path === '/api/admin/users',
      ),
    ).toBeGreaterThanOrEqual(meAnsweredAfter);

    // Act (row 3): «Roles», then «Create role» «On-call»; the API has withdrawn the right
    await followLink(
      user,
      within(panelNav).getByRole('link', { name: 'Roles' }),
      adminView.setPathname,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Roles' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('SRE')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create role' }));
    const dialog = await screen.findByRole('dialog', { name: 'New role' });
    await user.type(within(dialog).getByLabelText('Role name'), 'On-call');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    // Assert (row 3): the same address shows «No access», the ordinary sidebar and a menu without the panel item; no role is left
    expect(
      await screen.findByRole('heading', { level: 1, name: 'No access' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText('SRE')).toBeNull();
    expect(screen.queryByText('Super administrator')).toBeNull();
    expect(
      screen.queryByRole('navigation', { name: 'Admin panel' }),
    ).toBeNull();
    const adminHistory = screen.getByRole('navigation', {
      name: 'Chat history',
    });
    expect(
      await within(adminHistory).findByRole('link', { name: 'Release plan' }),
    ).toBeInTheDocument();
    expect(await userMenuItems(user)).toEqual([
      'My access',
      'Theme: Graphite',
      'Keyboard shortcuts',
      'Sign out',
    ]);
    expect(adminView.router.push).not.toHaveBeenCalled();
    expect(adminView.router.replace).not.toHaveBeenCalled();
    expect(adminView.assign).not.toHaveBeenCalled();
    // No panel request followed the 403; the dialog read the roles to copy from.
    expect(adminRequests(administrator)).toEqual([
      'GET /api/admin/users',
      'GET /api/admin/roles',
      'GET /api/admin/roles',
      'POST /api/admin/roles',
    ]);
    await waitFor(() =>
      expect(
        administrator.requests.find((request) => request.method === 'POST')
          ?.body,
      ).toEqual({ name: 'On-call' }),
    );
  });

  it(".UC-6 / UC-E6 / UC-E9: local accounts and password reset, roles of a user, the built-in role, rights and denies with their quotas, and the confirmed destructive actions send exactly the confirmed request and show the server's refusal", async () => {
    // Arrange: an administrator, the admin API as a store (Anna with «SRE» and «On-call», three roles, the rights of
    // «SRE», the registry with `jira` and `sentry`, the catalogue with Sonnet)
    const { store, handlers } = adminBackend();
    server.use(
      http.get(`${API}/api/auth/me`, () =>
        HttpResponse.json(
          currentUser({
            isAdmin: true,
            name: 'Greg Peters',
            email: 'igor@corp.example',
          }),
        ),
      ),
      ...handlers,
    );
    const api = trackRequests(server);
    const user = userEvent.setup({ delay: null });
    const view = renderWithRuntime({ pathname: '/admin/users' });
    const navigationSpies = () => [
      view.router.push,
      view.router.replace,
      view.assign,
    ];
    const open = async (pathname: string, title: string): Promise<void> => {
      view.setPathname(pathname);
      expect(
        await screen.findByRole('heading', { level: 1, name: title }),
      ).toBeInTheDocument();
    };
    let mark = 0;
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Users' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Anna Smith')).toBeInTheDocument();

    // Row 3 - the roles of Anna on her «Roles»; she has no local account, so no «Reset password»
    await open(`/admin/users/${ANYA}/roles`, 'Anna Smith');
    const anyaRoles = await screen.findByRole('table', { name: 'Roles' });
    expect(
      within(anyaRoles)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual(['SRERemove role', 'On-callRemove role']);
    expect(screen.queryByRole('button', { name: 'Reset password' })).toBeNull();
    mark = api.requests.length;
    await user.click(
      within(anyaRoles).getByRole('button', { name: 'Remove role: On-call' }),
    );
    await expectSent(
      api,
      mark,
      [
        {
          method: 'DELETE',
          path: `/api/admin/users/${ANYA}/roles/${DUTY}`,
          body: null,
        },
      ],
      `/api/admin/users/${ANYA}`,
    );
    await waitFor(() =>
      expect(
        within(anyaRoles).queryByRole('button', {
          name: 'Remove role: On-call',
        }),
      ).toBeNull(),
    );
    expect(
      within(anyaRoles).getByRole('button', { name: 'Remove role: SRE' }),
    ).toBeInTheDocument();

    // Act (row 3): «Assign role» offers only the roles she lacks
    await user.click(screen.getByRole('button', { name: 'Assign role' }));
    const roleItems = await screen.findAllByRole('menuitem');
    expect(roleItems.map((item) => item.textContent)).toEqual([
      'On-call',
      'Super administrator',
    ]);
    mark = api.requests.length;
    await user.click(screen.getByRole('menuitem', { name: 'On-call' }));
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PUT',
          path: `/api/admin/users/${ANYA}/roles/${DUTY}`,
          body: null,
        },
      ],
      `/api/admin/users/${ANYA}`,
    );
    expect(
      await within(anyaRoles).findByRole('button', {
        name: 'Remove role: On-call',
      }),
    ).toBeInTheDocument();

    // Act (row 3): «Give personally» on her «Permissions»
    view.setPathname(`/admin/users/${ANYA}/rights`);
    expect(await screen.findByText('no')).toBeInTheDocument();
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Give personally' }));
    let confirm = await screen.findByRole('alertdialog', {
      name: 'Give Anna Smith the admin permission?',
    });
    expect(
      within(confirm).getByText(
        'The user will be able to manage accounts, roles, permissions, sign-in methods, MCP servers and models.',
      ),
    ).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(changesSince(api, mark)).toEqual([]);
    expect(screen.getByText('no')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Give personally' }),
      ).toHaveFocus(),
    );
    await user.click(screen.getByRole('button', { name: 'Give personally' }));
    confirm = await screen.findByRole('alertdialog', {
      name: 'Give Anna Smith the admin permission?',
    });
    await user.click(
      within(confirm).getByRole('button', { name: 'Give permission' }),
    );
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PUT',
          path: `/api/admin/users/${ANYA}/admin`,
          body: { enabled: true },
        },
      ],
      `/api/admin/users/${ANYA}`,
    );
    expect(await screen.findByText('yes: personally')).toBeInTheDocument();
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Remove personally' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PUT',
          path: `/api/admin/users/${ANYA}/admin`,
          body: { enabled: false },
        },
      ],
      `/api/admin/users/${ANYA}`,
    );
    expect(await screen.findByText('no')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Give personally' }),
    ).toBeInTheDocument();

    // Row 5 - a personal deny and a personal quota of Anna on her «Models»: a deny is sent as a deny, with no quota
    view.setPathname(`/admin/users/${ANYA}/models`);
    expect(
      await screen.findByText('No personal model permissions'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Deny a model' }));
    const denyDialog = await screen.findByRole('dialog', {
      name: 'Deny a model',
    });
    expect(within(denyDialog).queryByLabelText('Monthly quota, $')).toBeNull();
    await chooseOption(user, denyDialog, 'Model', 'Claude Sonnet 4.5');
    mark = api.requests.length;
    await user.click(within(denyDialog).getByRole('button', { name: 'Deny' }));
    await expectSent(
      api,
      mark,
      [
        {
          method: 'POST',
          path: '/api/admin/grants',
          body: {
            userId: ANYA,
            effect: 'deny',
            target: { kind: 'model', model: SONNET },
          },
        },
      ],
      `/api/admin/grants?userId=${ANYA}`,
    );
    const personal = await screen.findByRole('table', {
      name: 'Models',
    });
    expect(rowCells(personal, 'Claude Sonnet 4.5')).toEqual([
      'Claude Sonnet 4.5',
      'Block',
      '—',
      '',
    ]);

    await user.click(screen.getByRole('button', { name: 'Allow a model' }));
    const personalAllow = await screen.findByRole('dialog', {
      name: 'Allow a model',
    });
    await chooseOption(user, personalAllow, 'Model', 'Claude Sonnet 4.5');
    await user.type(
      within(personalAllow).getByLabelText('Monthly quota, $'),
      '30',
    );
    mark = api.requests.length;
    await user.click(
      within(personalAllow).getByRole('button', { name: 'Allow' }),
    );
    await expectSent(
      api,
      mark,
      [
        {
          method: 'POST',
          path: '/api/admin/grants',
          body: {
            userId: ANYA,
            effect: 'allow',
            target: { kind: 'model', model: SONNET },
            quotaUsd: 30,
          },
        },
      ],
      `/api/admin/grants?userId=${ANYA}`,
    );
    // The deny and the allow of the same model are two rows, in the server's order.
    await waitFor(() =>
      expect(within(personal).getAllByText('Claude Sonnet 4.5')).toHaveLength(
        2,
      ),
    );
    // The header row holds a `td` for the actions column: only rows with a key are grants.
    expect(
      within(personal)
        .getAllByRole('row')
        .filter((row) => row.hasAttribute('data-row-key'))
        .map((row) =>
          Array.from(row.querySelectorAll('td'), (cell) => cell.textContent),
        ),
    ).toEqual([
      ['Claude Sonnet 4.5', 'Block', '—', ''],
      ['Claude Sonnet 4.5', 'Permission', '$30', ''],
    ]);

    // Row 9 - blocking: «Cancel» and Escape send nothing; the confirmation sends one POST while its button is unavailable
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Suspend' }));
    confirm = await screen.findByRole('alertdialog', {
      name: 'Suspend Anna Smith?',
    });
    expect(
      within(confirm).getByText(
        "The user's sessions end at once, and running agents stop at their next step. Chats and data are kept.",
      ),
    ).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Suspend' }));
    await screen.findByRole('alertdialog', {
      name: 'Suspend Anna Smith?',
    });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(changesSince(api, mark)).toEqual([]);

    const blockAnswer = deferred();
    server.use(
      http.post(
        `${API}/api/admin/users/:id/block`,
        async ({ params }) => {
          await blockAnswer.promise;
          const found = store.users.find((entry) => entry.id === params.id);
          if (found !== undefined) found.status = 'disabled';
          return HttpResponse.json(
            adminUserSummary({ id: ANYA, status: 'disabled' }),
          );
        },
        { once: true },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Suspend' }));
    confirm = await screen.findByRole('alertdialog', {
      name: 'Suspend Anna Smith?',
    });
    const blockButton = within(confirm).getByRole('button', {
      name: 'Suspend',
    });
    await user.click(blockButton);
    await waitFor(() => expect(blockButton).toBeDisabled());
    await user.click(blockButton);
    blockAnswer.resolve();
    await expectSent(
      api,
      mark,
      [{ method: 'POST', path: `/api/admin/users/${ANYA}/block`, body: null }],
      `/api/admin/users/${ANYA}`,
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(
      await screen.findByRole('button', { name: 'Reactivate' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Suspended')).toBeInTheDocument();
    expect(await screen.findByText('User suspended')).toBeInTheDocument();

    // Row 9 - a 404 of a page action: «Record not found», no text at the action, the user read again
    server.use(
      http.post(
        `${API}/api/admin/users/:id/unblock`,
        () => apiError(404, IdentityErrorCode.USER_NOT_FOUND, 'User not found'),
        {
          once: true,
        },
      ),
    );
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Reactivate' }));
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Record not found',
      }),
    ).toBeInTheDocument();
    await expectSent(
      api,
      mark,
      [
        {
          method: 'POST',
          path: `/api/admin/users/${ANYA}/unblock`,
          body: null,
        },
      ],
      `/api/admin/users/${ANYA}`,
    );
    expect(screen.queryByText(/Couldn't save/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reactivate' })).toBeNull();

    // Row 4 - the built-in role: first in the list, no «Rename» / «Delete», its admin right cannot be switched off
    await open('/admin/roles', 'Roles');
    const roles = await screen.findByRole('table', { name: 'Roles' });
    expect(
      within(roles)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual(['Super administratorbuilt-in0yes', 'SRE1—', 'On-call1—']);
    await open(`/admin/roles/${BUILTIN_ROLE}/rights`, 'Super administrator');
    expect(screen.getByText('built-in')).toBeInTheDocument();
    const builtinSwitch = await screen.findByRole('switch', {
      name: 'Admin permission',
    });
    expect(builtinSwitch).toBeChecked();
    expect(builtinSwitch).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.queryByRole('button', { name: 'Actions: Super administrator' }),
    ).toBeNull();
    expect(screen.queryByText('Rename')).toBeNull();
    expect(screen.queryByText('Delete')).toBeNull();

    // Row 4: the switch of «On-call» sends `{ isAdmin }`
    await open(`/admin/roles/${DUTY}/rights`, 'On-call');
    const dutySwitch = await screen.findByRole('switch', {
      name: 'Admin permission',
    });
    expect(dutySwitch).not.toBeChecked();
    mark = api.requests.length;
    await user.click(dutySwitch);
    confirm = await screen.findByRole('alertdialog', {
      name: 'Give the “On-call” role the admin permission?',
    });
    expect(
      within(confirm).getByText(
        'Every user of the role will become an admin: 1.',
      ),
    ).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(changesSince(api, mark)).toEqual([]);
    expect(dutySwitch).not.toBeChecked();
    await waitFor(() => expect(dutySwitch).toHaveFocus());
    await user.click(dutySwitch);
    confirm = await screen.findByRole('alertdialog', {
      name: 'Give the “On-call” role the admin permission?',
    });
    await user.click(
      within(confirm).getByRole('button', { name: 'Give permission' }),
    );
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PATCH',
          path: `/api/admin/roles/${DUTY}`,
          body: { isAdmin: true },
        },
      ],
      `/api/admin/roles/${DUTY}`,
    );
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Admin permission' }),
      ).toBeChecked(),
    );
    mark = api.requests.length;
    await user.click(screen.getByRole('switch', { name: 'Admin permission' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PATCH',
          path: `/api/admin/roles/${DUTY}`,
          body: { isAdmin: false },
        },
      ],
      `/api/admin/roles/${DUTY}`,
    );
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Admin permission' }),
      ).not.toBeChecked(),
    );

    // Row 9 - deleting a role: `409 BUILTIN_ROLE` is shown in the dialog and the role is read again; the confirmed
    // delete sends one DELETE, opens the list with the toast and the focus on its `h1`
    server.use(
      http.delete(
        `${API}/api/admin/roles/:id`,
        () =>
          apiError(
            409,
            IdentityErrorCode.BUILTIN_ROLE,
            'The built-in role cannot be changed',
          ),
        {
          once: true,
        },
      ),
    );
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Actions: On-call' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    confirm = await screen.findByRole('alertdialog', {
      name: 'Delete the “On-call” role?',
    });
    expect(
      within(confirm).getByText(
        "The role's users lose its access and permissions at once.",
      ),
    ).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent(
      "Couldn't save: The built-in role cannot be changed",
    );
    await expectSent(
      api,
      mark,
      [{ method: 'DELETE', path: `/api/admin/roles/${DUTY}`, body: null }],
      `/api/admin/roles/${DUTY}`,
    );
    mark = api.requests.length;
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith('/admin/roles'),
    );
    await waitFor(() =>
      expect(changesSince(api, mark)).toEqual([
        { method: 'DELETE', path: `/api/admin/roles/${DUTY}`, body: null },
      ]),
    );
    expect(await screen.findByText('Role deleted')).toBeInTheDocument();
    view.setPathname('/admin/roles');
    const rolesTitle = await screen.findByRole('heading', {
      level: 1,
      name: 'Roles',
    });
    await waitFor(() => expect(rolesTitle).toHaveFocus());
    await waitFor(() =>
      expect(
        within(screen.getByRole('table', { name: 'Roles' }))
          .getAllByRole('row')
          .slice(1)
          .map((row) => row.textContent),
      ).toEqual(['Super administratorbuilt-in0yes', 'SRE1—']),
    );
    expect(readsAfterChange(api, mark)).toContain('/api/admin/roles');

    // Row 5 - the rights of «SRE»: models only, none yet
    await open(`/admin/roles/${SRE}/models`, 'SRE');
    // No grant yet: the section shows its empty state, not a table; the tab's panel holds the section.
    expect(
      await screen.findByText("The role isn't allowed any model"),
    ).toBeInTheDocument();
    const sreGrants = screen.getByRole('tabpanel', { name: 'Models' });

    // Row 5 and row 6 - a model with a quota of 50; each refusal of the server keeps the dialog open with its fields
    // and changes no row
    await user.click(screen.getByRole('button', { name: 'Allow a model' }));
    const modelDialog = await screen.findByRole('dialog', {
      name: 'Allow a model',
    });
    await chooseOption(user, modelDialog, 'Model', 'Claude Sonnet 4.5');
    await user.type(
      within(modelDialog).getByLabelText('Monthly quota, $'),
      '50',
    );
    const rightsBefore = sreGrants.textContent;
    const refusals: Array<{ answer: () => Response; text: string }> = [
      {
        answer: () =>
          apiError(
            422,
            AccessErrorCode.GRANT_INVALID,
            'Quota out of range',
            'quota_out_of_range',
          ),
        text: 'Quota — $0.01 to $1,000,000, at most two decimal places',
      },
    ];
    mark = api.requests.length;
    for (const refusal of refusals) {
      server.use(
        http.post(`${API}/api/admin/grants`, refusal.answer, { once: true }),
      );
      await user.click(
        within(modelDialog).getByRole('button', { name: 'Allow' }),
      );
      expect(
        await within(modelDialog).findByText(refusal.text),
      ).toBeInTheDocument();
      expect(
        within(modelDialog).getByRole('combobox', { name: 'Model' }),
      ).toHaveTextContent('Claude Sonnet 4.5');
      expect(
        within(modelDialog).getByLabelText('Monthly quota, $'),
      ).toHaveValue('50');
    }
    expect(
      within(modelDialog).getByLabelText('Monthly quota, $'),
    ).toHaveAttribute('aria-invalid', 'true');
    expect(sreGrants.textContent).toBe(rightsBefore);
    await user.click(
      within(modelDialog).getByRole('button', { name: 'Allow' }),
    );
    const modelGrantBody = {
      roleId: SRE,
      effect: 'allow',
      target: { kind: 'model', model: SONNET },
      quotaUsd: 50,
    };
    await expectSent(
      api,
      mark,
      refusals.concat(refusals.slice(0, 1)).map(() => ({
        method: 'POST',
        path: '/api/admin/grants',
        body: modelGrantBody,
      })),
      `/api/admin/grants?roleId=${SRE}`,
    );
    expect(changesSince(api, mark)).toHaveLength(2);
    expect(
      await within(sreGrants).findByText('Claude Sonnet 4.5'),
    ).toBeInTheDocument();
    expect(rowCells(sreGrants, 'Claude Sonnet 4.5')).toEqual([
      'Claude Sonnet 4.5',
      'Permission',
      '$50',
      '',
    ]);

    // Row 5: reopening Anna and the role shows 30 and 50 as they were set
    await open(`/admin/users/${ANYA}/models`, 'Anna Smith');
    const anyaRights = await screen.findByRole('table', {
      name: 'Models',
    });
    // Her deny and her allow of the same model: the allow keeps its quota.
    await waitFor(() =>
      expect(within(anyaRights).getAllByText('Claude Sonnet 4.5')).toHaveLength(
        2,
      ),
    );
    expect(
      within(anyaRights)
        .getAllByRole('row')
        .filter((row) => row.hasAttribute('data-row-key'))
        .map((row) =>
          Array.from(row.querySelectorAll('td'), (cell) => cell.textContent),
        ),
    ).toContainEqual(['Claude Sonnet 4.5', 'Permission', '$30', '']);
    await open(`/admin/roles/${SRE}/models`, 'SRE');
    const rights = await screen.findByRole('table', { name: 'Models' });
    expect(
      await within(rights).findByText('Claude Sonnet 4.5'),
    ).toBeInTheDocument();
    expect(rowCells(rights, 'Claude Sonnet 4.5')).toEqual([
      'Claude Sonnet 4.5',
      'Permission',
      '$50',
      '',
    ]);

    // Row 5: «Change quota» 80, then an emptied field; the list shows what the new read returns
    const modelGrant = store.grants.find(
      (entry) => entry.holder.id === SRE && entry.target.kind === 'model',
    );
    const changeQuota = async (typed: string): Promise<void> => {
      await user.click(
        within(rights).getByRole('button', {
          name: 'Actions: Claude Sonnet 4.5',
        }),
      );
      expect(
        (await screen.findAllByRole('menuitem')).map(
          (item) => item.textContent,
        ),
      ).toEqual(['Change quota', 'Remove']);
      await user.click(screen.getByRole('menuitem', { name: 'Change quota' }));
      const quotaDialog = await screen.findByRole('dialog', {
        name: 'Change quota',
      });
      await user.clear(within(quotaDialog).getByLabelText('Monthly quota, $'));
      if (typed !== '')
        await user.type(
          within(quotaDialog).getByLabelText('Monthly quota, $'),
          typed,
        );
      mark = api.requests.length;
      await user.click(
        within(quotaDialog).getByRole('button', { name: 'Save' }),
      );
    };
    await changeQuota('80');
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PATCH',
          path: `/api/admin/grants/${modelGrant?.id}`,
          body: { quotaUsd: 80 },
        },
      ],
      `/api/admin/grants?roleId=${SRE}`,
    );
    await waitFor(() =>
      expect(rowCells(rights, 'Claude Sonnet 4.5')).toEqual([
        'Claude Sonnet 4.5',
        'Permission',
        '$80',
        '',
      ]),
    );
    await changeQuota('');
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PATCH',
          path: `/api/admin/grants/${modelGrant?.id}`,
          body: { quotaUsd: null },
        },
      ],
      `/api/admin/grants?roleId=${SRE}`,
    );
    await waitFor(() =>
      expect(rowCells(rights, 'Claude Sonnet 4.5')).toEqual([
        'Claude Sonnet 4.5',
        'Permission',
        'no quota',
        '',
      ]),
    );

    // Row 9 - «Remove» sends one DELETE without a dialog (UC-E9)
    await user.click(
      within(rights).getByRole('button', {
        name: 'Actions: Claude Sonnet 4.5',
      }),
    );
    expect(
      (await screen.findAllByRole('menuitem')).map((item) => item.textContent),
    ).toEqual(['Change quota', 'Remove']);
    mark = api.requests.length;
    await user.click(screen.getByRole('menuitem', { name: 'Remove' }));
    await expectSent(
      api,
      mark,
      [
        {
          method: 'DELETE',
          path: `/api/admin/grants/${modelGrant?.id}`,
          body: null,
        },
      ],
      `/api/admin/grants?roleId=${SRE}`,
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    // The last grant is gone: the section's empty state replaces its table.
    expect(
      await screen.findByText("The role isn't allowed any model"),
    ).toBeInTheDocument();
    expect(screen.queryByText('Claude Sonnet 4.5')).toBeNull();

    // Row 1 - a local account; the account rows come last, so a defect in them does not hide the rights rows
    await open('/admin/users', 'Users');
    expect(await screen.findByText('Anna Smith')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    const accountDialog = await screen.findByRole('dialog', {
      name: 'New account',
    });
    await user.type(within(accountDialog).getByLabelText('Login'), 'anya');
    await user.type(within(accountDialog).getByLabelText('Name'), 'Bob Kim');
    await user.type(
      within(accountDialog).getByLabelText('Email'),
      'boris@corp.example',
    );
    await user.type(
      within(accountDialog).getByLabelText('Initial password'),
      'Kh7short',
    );
    mark = api.requests.length;
    await user.click(
      within(accountDialog).getByRole('button', { name: 'Create' }),
    );

    // Assert (row 1): a password of 8 characters sends nothing; the focus is on its field with the rule
    const passwordField =
      within(accountDialog).getByLabelText('Initial password');
    await waitFor(() => expect(passwordField).toHaveFocus());
    expect(
      within(accountDialog).getByText('Password — 12 to 256 characters'),
    ).toBeInTheDocument();
    expect(changesSince(api, mark)).toEqual([]);

    // Act (row 1): a valid password, but the login is taken
    server.use(
      http.post(
        `${API}/api/admin/users`,
        () => apiError(409, IdentityErrorCode.LOGIN_TAKEN, 'Login is taken'),
        {
          once: true,
        },
      ),
    );
    const password = 'Kh7short-Start-2026';
    await user.type(passwordField, '-Start-2026');
    await user.click(
      within(accountDialog).getByRole('button', { name: 'Create' }),
    );

    // Assert (row 1): «This login is already taken» at «Login», every field kept
    expect(
      await within(accountDialog).findByText('This login is already taken'),
    ).toBeInTheDocument();
    expect(within(accountDialog).getByLabelText('Login')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(within(accountDialog).getByLabelText('Name')).toHaveValue('Bob Kim');
    expect(within(accountDialog).getByLabelText('Email')).toHaveValue(
      'boris@corp.example',
    );
    expect(passwordField).toHaveValue(password);

    // Act (row 1): another login
    await user.clear(within(accountDialog).getByLabelText('Login'));
    await user.type(within(accountDialog).getByLabelText('Login'), 'boris');
    await user.click(
      within(accountDialog).getByRole('button', { name: 'Create' }),
    );

    // Assert (row 1): two POSTs with the typed fields, the list read again, the row «local» with the login, the toast names the login
    const accountBody = {
      login: 'anya',
      name: 'Bob Kim',
      email: 'boris@corp.example',
      password,
    };
    await expectSent(
      api,
      mark,
      [
        { method: 'POST', path: '/api/admin/users', body: accountBody },
        {
          method: 'POST',
          path: '/api/admin/users',
          body: { ...accountBody, login: 'boris' },
        },
      ],
      '/api/admin/users',
    );
    expect(
      await screen.findByText('Account boris created'),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const users = screen.getByRole('table', { name: 'Users' });
    expect(
      await within(users).findByText('boris · boris@corp.example'),
    ).toBeInTheDocument();
    expect(rowCells(users, 'Bob Kim')[0]).toBe(
      'Bob Kimlocalboris · boris@corp.example',
    );
    expect(rowCells(users, 'Anna Smith')[0]).toBe(
      'Anna Smithanya@corp.example',
    );
    // The dialog opened again starts empty: the password did not outlive the dialog that sent it (Invariant 3)
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    const reopened = await screen.findByRole('dialog', {
      name: 'New account',
    });
    expect(within(reopened).getByLabelText('Initial password')).toHaveValue('');
    expect(within(reopened).getByLabelText('Login')).toHaveValue('');
    await user.click(within(reopened).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expectNowhere(password, { spies: navigationSpies() });

    // Row 2 - password reset of that user
    await followLink(
      user,
      within(users).getByRole('link', { name: /Bob Kim/ }),
      view.setPathname,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Bob Kim' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset password' }));
    let resetDialog = await screen.findByRole('dialog', {
      name: 'New password for Bob Kim',
    });
    const newPassword = 'Reset-Pass-4471x';
    await user.type(
      within(resetDialog).getByLabelText('New password'),
      newPassword,
    );
    mark = api.requests.length;
    await user.click(
      within(resetDialog).getByRole('button', { name: 'Reset' }),
    );

    // Assert (row 2): one PUT with the password, the notice, a new read; the password is nowhere afterwards
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PUT',
          path: `/api/admin/users/${BORIS}/password`,
          body: { password: newPassword },
        },
      ],
      `/api/admin/users/${BORIS}`,
    );
    expect(
      await screen.findByText('Password reset — give the new one to the user'),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expectNowhere(newPassword, { spies: navigationSpies() });
    await user.click(screen.getByRole('button', { name: 'Reset password' }));
    resetDialog = await screen.findByRole('dialog', {
      name: 'New password for Bob Kim',
    });
    expect(within(resetDialog).getByLabelText('New password')).toHaveValue('');
    await user.click(
      within(resetDialog).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }, 120_000);

  it(".UC-10 / UC-E3 / UC-E4 / UC-E5 / UC-E8: provider fields and copyable data per type, a refused enable returns the switch, a secret is never read back, session hours are sent as minutes, a server registers and returns from the owner's sign-in with its tools, and refresh without an administrator account goes to the connect address", async () => {
    // Arrange: an administrator, no providers yet, the default sign-in settings without an address, the registry with `jira`
    const { store, handlers } = signInBackend();
    server.use(
      http.get(`${API}/api/auth/me`, () =>
        HttpResponse.json(
          currentUser({
            isAdmin: true,
            name: 'Greg Peters',
            email: 'igor@corp.example',
          }),
        ),
      ),
      ...handlers,
    );
    const api = trackRequests(server);
    const user = userEvent.setup({ delay: null });
    const writeText = stubClipboard();
    let view = renderWithRuntime({ pathname: '/admin/sign-in' });
    const navigationSpies = () => [
      view.router.push,
      view.router.replace,
      view.assign,
    ];
    const open = async (pathname: string, title: string): Promise<void> => {
      view.setPathname(pathname);
      expect(
        await screen.findByRole('heading', { level: 1, name: title }),
      ).toBeInTheDocument();
    };
    const connectRequests = (): string[] =>
      api.requests
        .filter((request) => request.path.endsWith('/connect'))
        .map((request) => request.path);
    const googleWarning =
      'An enabled Google provider lets in anyone with a Google account: the first sign-in creates an account with the basic access of the “All users” role. Keep the access of this role narrow.';
    let mark = 0;

    // Row 1 - «Sign-in»: the permanent password row comes first and is not from the response
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sign-in' }),
    ).toBeInTheDocument();
    const methods = await screen.findByRole('table', {
      name: 'Sign-in methods',
    });
    expect(bodyRows(methods)).toEqual(['Login and passwordbuilt-inAlways on']);
    expect(within(methods).queryAllByRole('link')).toEqual([]);
    expect(readsAfterChange(api, 0)).toContain('/api/admin/providers');

    // Row 4 - sign-in settings: hours from the stored minutes, the page address while none is saved
    const address = await screen.findByLabelText('Overture OS public address');
    expect(address).toHaveValue('http://api.test');
    const idle = screen.getByLabelText('Without activity');
    expect(idle).toHaveValue('8');
    expect(screen.getByLabelText('Total since sign-in')).toHaveValue('24');

    await user.clear(idle);
    await user.type(idle, '0,3');
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(idle).toHaveFocus());
    expect(
      screen.getByText('Enter 0.25 to 24 hours in steps of 0.25'),
    ).toBeInTheDocument();
    expect(changesSince(api, mark)).toEqual([]);

    // Act (row 4): the public address and 0,25 hours
    await user.clear(address);
    await user.type(address, 'https://overture-os.corp.example');
    await user.clear(idle);
    await user.type(idle, '0,25');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    // Assert (row 4): ONE PUT with both limits in minutes, then the fields show the new read
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PUT',
          path: '/api/admin/settings/sign-in',
          body: {
            publicUrl: 'https://overture-os.corp.example',
            idleMinutes: 15,
            absoluteMinutes: 1440,
          },
        },
      ],
      '/api/admin/settings/sign-in',
    );
    expect(
      await screen.findByText('Sign-in settings saved'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByLabelText('Without activity')).toHaveValue('0.25'),
    );
    expect(screen.getByLabelText('Total since sign-in')).toHaveValue('24');
    expect(screen.getByLabelText('Overture OS public address')).toHaveValue(
      'https://overture-os.corp.example',
    );

    // Row 1 - a new provider: Google by default with its warning; OIDC drops both and sends `{ type, name }`
    await followLink(
      user,
      screen.getByRole('link', { name: 'Add provider' }),
      view.setPathname,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'New provider' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Google' })).toBeChecked();
    expect(screen.getByLabelText('Button name')).toHaveValue('Google');
    expect(screen.getByText(googleWarning)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'OIDC' }));
    expect(screen.queryByText(googleWarning)).toBeNull();
    expect(screen.getByLabelText('Button name')).toHaveValue('');
    await user.type(screen.getByLabelText('Button name'), 'Okta');
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(`/admin/sign-in/${OKTA}`),
    );
    await waitFor(() =>
      expect(changesSince(api, mark)).toEqual([
        {
          method: 'POST',
          path: '/api/admin/providers',
          body: { type: 'oidc', name: 'Okta' },
        },
      ]),
    );

    // Assert (row 1): the OIDC page has «Issuer», «Client ID» and an empty «Client secret»; both values copy exactly
    await open(`/admin/sign-in/${OKTA}`, 'Okta');
    expect(screen.getByLabelText('Issuer')).toHaveValue('');
    expect(screen.getByLabelText('Client ID')).toHaveValue('');
    expect(screen.getByLabelText('Client secret')).toHaveAttribute(
      'type',
      'password',
    );
    const redirectUri = `https://overture-os.corp.example/api/auth/oauth/${OKTA}/callback`;
    expect(screen.getByText(redirectUri)).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Copy: Redirect URI' }),
    );
    expect(writeText).toHaveBeenLastCalledWith(redirectUri);
    expect(await screen.findAllByText('Copied')).not.toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Copy: Scopes' }));
    expect(writeText).toHaveBeenLastCalledWith('openid email profile');
    expect(writeText).toHaveBeenCalledTimes(2);

    // Row 3 - the client secret (UC-E3): the check refuses the settings (`422 PROVIDER_CHECK_FAILED`)
    const secret = 'okta-secret-9f3K2xQ';
    await user.type(screen.getByLabelText('Issuer'), 'https://corp.okta.com');
    await user.type(screen.getByLabelText('Client ID'), 'overture-os-client');
    await user.type(screen.getByLabelText('Client secret'), secret);
    server.use(
      http.patch(
        `${API}/api/admin/providers/:id`,
        () =>
          apiError(
            422,
            IdentityErrorCode.PROVIDER_CHECK_FAILED,
            'Provider check failed',
            'invalid_document',
          ),
        { once: true },
      ),
    );
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Save' }));

    // Assert (row 3): the form error, every field kept; the typed secret is only in its own field
    expect(
      await screen.findByText(
        "Couldn't check the provider settings: there's no OIDC description for this Issuer at this address. The settings weren't saved.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Issuer')).toHaveValue(
      'https://corp.okta.com',
    );
    expect(screen.getByLabelText('Client ID')).toHaveValue(
      'overture-os-client',
    );
    expect(screen.getByLabelText('Client secret')).toHaveValue(secret);
    expectNowhere(secret, {
      exceptInput: 'Client secret',
      spies: navigationSpies(),
    });

    // Act (row 3): the same save accepted
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const oktaOptions = {
      issuer: 'https://corp.okta.com',
      clientId: 'overture-os-client',
    };
    const oktaSave = {
      method: 'PATCH',
      path: `/api/admin/providers/${OKTA}`,
      body: { name: 'Okta', options: { ...oktaOptions, clientSecret: secret } },
    };
    await expectSent(
      api,
      mark,
      [oktaSave, oktaSave],
      `/api/admin/providers/${OKTA}`,
    );

    // Assert (row 3): «Set» with «Replace» and no input; the secret is nowhere
    expect(
      await screen.findByRole('button', { name: 'Replace: Client secret' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Set')).toBeInTheDocument();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expectNowhere(secret, { spies: navigationSpies() });

    // Act (row 3): renaming without «Replace» sends no secret key at all
    mark = api.requests.length;
    await user.clear(screen.getByLabelText('Button name'));
    await user.type(screen.getByLabelText('Button name'), 'Okta SSO');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PATCH',
          path: `/api/admin/providers/${OKTA}`,
          body: { name: 'Okta SSO', options: oktaOptions },
        },
      ],
      `/api/admin/providers/${OKTA}`,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Okta SSO' }),
    ).toBeInTheDocument();

    // Act (row 3): «Replace» -> a new value -> «Save» sends it once
    const replacement = 'okta-secret-rotated-7Qp';
    await user.click(
      screen.getByRole('button', { name: 'Replace: Client secret' }),
    );
    await user.type(screen.getByLabelText('Client secret'), replacement);
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PATCH',
          path: `/api/admin/providers/${OKTA}`,
          body: {
            name: 'Okta SSO',
            options: { ...oktaOptions, clientSecret: replacement },
          },
        },
      ],
      `/api/admin/providers/${OKTA}`,
    );
    expect(
      await screen.findByRole('button', { name: 'Replace: Client secret' }),
    ).toBeInTheDocument();
    expectNowhere(replacement, { spies: navigationSpies() });
    expectNowhere(secret, { spies: navigationSpies() });

    // Row 1 - a Google provider: «Client ID» and «Client secret» without «Issuer», the warning, no «Scopes»
    await open('/admin/sign-in/new', 'New provider');
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(`/admin/sign-in/${GOOGLE}`),
    );
    await waitFor(() =>
      expect(changesSince(api, mark)).toEqual([
        {
          method: 'POST',
          path: '/api/admin/providers',
          body: { type: 'google', name: 'Google' },
        },
      ]),
    );
    await open(`/admin/sign-in/${GOOGLE}`, 'Google');
    expect(screen.getByLabelText('Client ID')).toHaveValue('');
    expect(screen.getByLabelText('Client secret')).toHaveAttribute(
      'type',
      'password',
    );
    expect(screen.queryByLabelText('Issuer')).toBeNull();
    expect(screen.getByText(googleWarning)).toBeInTheDocument();
    expect(
      screen.getByText(
        `https://overture-os.corp.example/api/auth/oauth/${GOOGLE}/callback`,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy: Redirect URI' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy: Scopes' })).toBeNull();

    // Row 2 - enabling: each refusal puts the switch back with its text under it (role `alert`)
    await open('/admin/sign-in', 'Sign-in');
    const providers = await screen.findByRole('table', {
      name: 'Sign-in methods',
    });
    await waitFor(() =>
      expect(rowCells(providers, 'Okta SSO').slice(0, 2)).toEqual([
        'Okta SSO',
        'OIDC',
      ]),
    );
    expect(rowCells(providers, 'Google').slice(0, 2)).toEqual([
      'Google',
      'Google',
    ]);
    const refusedEnables = [
      {
        id: OKTA,
        name: 'Okta SSO',
        answer: () =>
          apiError(
            409,
            IdentityErrorCode.PUBLIC_URL_REQUIRED,
            'Public URL is required',
          ),
        text: 'Save the Overture OS public address in the sign-in settings first.',
      },
    ];
    for (const refused of refusedEnables) {
      const toggle = within(providers).getByRole('switch', {
        name: `On: ${refused.name}`,
      });
      expect(toggle).not.toBeChecked();
      server.use(
        http.patch(`${API}/api/admin/providers/:id`, refused.answer, {
          once: true,
        }),
      );
      mark = api.requests.length;
      await user.click(toggle);
      const refusal = await within(providers).findByText(refused.text);
      expect(refusal).toHaveAttribute('role', 'alert');
      await waitFor(() => expect(toggle).not.toBeChecked());
      await waitFor(() =>
        expect(changesSince(api, mark)).toEqual([
          {
            method: 'PATCH',
            path: `/api/admin/providers/${refused.id}`,
            body: { enabled: true },
          },
        ]),
      );
    }
    expect(screen.queryByText('Public URL is required')).toBeNull();

    // Act (row 2): an accepted enable - the switch stands on from the new read of the list
    mark = api.requests.length;
    await user.click(
      within(providers).getByRole('switch', { name: 'On: Okta SSO' }),
    );
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PATCH',
          path: `/api/admin/providers/${OKTA}`,
          body: { enabled: true },
        },
      ],
      '/api/admin/providers',
    );
    await waitFor(() =>
      expect(
        within(providers).getByRole('switch', { name: 'On: Okta SSO' }),
      ).toBeChecked(),
    );
    expect(
      within(providers).queryByText(
        'Save the Overture OS public address in the sign-in settings first.',
      ),
    ).toBeNull();

    // Row 3: a reload of the provider's page reads «Set» and neither secret
    await open(`/admin/sign-in/${OKTA}`, 'Okta SSO');
    expect(
      await screen.findByRole('button', { name: 'Replace: Client secret' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Issuer')).toHaveValue(
      'https://corp.okta.com',
    );
    expectNowhere(replacement, { spies: navigationSpies() });
    expectNowhere(secret, { spies: navigationSpies() });

    // Row 5 - register a personal-OAuth server: no token key, the TAB goes to the connect address
    await open('/admin/servers', 'MCP servers');
    const registry = await screen.findByRole('table', { name: 'MCP servers' });
    expect(rowCells(registry, 'jira')).toEqual([
      'jirahttps://jira.example/mcp',
      'Personal OAuth',
      '0',
      'Waiting for the admin account',
    ]);
    await followLink(
      user,
      screen.getByRole('link', { name: 'Register server' }),
      view.setPathname,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Registration' }),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('Name'), 'sentry');
    await user.type(
      screen.getByLabelText('Address'),
      'https://mcp.sentry.dev/mcp',
    );
    expect(screen.getByLabelText('Access token')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Personal OAuth' }));
    expect(screen.queryByLabelText('Access token')).toBeNull();
    // The Redirect URI is the API's address for the name, not one the browser builds from its own origin.
    expect(
      await screen.findByText(
        'https://overture-os.corp.example/api/mcp/oauth/callback/sentry',
      ),
    ).toBeInTheDocument();
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Register' }));

    // Assert (row 5): one POST, then a navigation of the tab - not a request - to the connect address
    await waitFor(() =>
      expect(view.assign).toHaveBeenCalledWith(connectAddress('sentry')),
    );
    expect(view.assign).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(changesSince(api, mark)).toEqual([
        {
          method: 'POST',
          path: '/api/admin/mcp-servers',
          body: {
            name: 'sentry',
            url: 'https://mcp.sentry.dev/mcp',
            mode: 'oauth',
          },
        },
      ]),
    );
    expect(connectRequests()).toEqual([]);
    expect(view.router.push).not.toHaveBeenCalledWith('/admin/servers/sentry');

    // Act (row 5): the owner signs in at Sentry, the API reads the tools and sends the tab back with `?connected=1`
    store.servers = store.servers.map((entry) =>
      entry.name === 'sentry'
        ? mcpServerView({ name: 'sentry', url: 'https://mcp.sentry.dev/mcp' })
        : entry,
    );
    view.unmount();
    view = renderWithRuntime({
      pathname: '/admin/servers/sentry',
      search: '?connected=1',
    });

    // Assert (row 5): «On» and the tools with «reads» / «changes»; `connected` is gone from the address
    expect(
      await screen.findByRole('heading', { level: 1, name: 'sentry' }),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/admin/servers/sentry');
    expect(window.location.search).toBe('');
    expect(screen.getByRole('switch', { name: 'On' })).toBeChecked();
    expect(toolGroups('sentry')).toEqual(['Change: sentry: update_issue']);
    expect(screen.getByText('Change · 1')).toBeInTheDocument();
    expect(screen.getByText('Read · 1')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Read: sentry' }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('alert')).toBeNull();

    // Row 5 - `?error=connect_failed` on a server still waiting: its text once and «Connect my account» to the connect address
    view.unmount();
    view = renderWithRuntime({
      pathname: '/admin/servers/jira',
      search: '?error=connect_failed',
    });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'jira' }),
    ).toBeInTheDocument();
    expect(window.location.search).toBe('');
    expect(
      screen.getAllByText(
        "Couldn't connect your account: the sign-in was canceled or not finished. Try again.",
      ),
    ).toHaveLength(1);
    expect(
      screen.getByText('Waiting for the admin account'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Connect my account' }),
    ).toHaveAttribute('href', connectAddress('jira'));

    // Row 5 - `?error=tools_failed`: its text above the table, read once - the page opened again has none
    const toolsFailed =
      "Account connected, but the tool list couldn't be fetched. Click “Refresh list”.";
    view.unmount();
    view = renderWithRuntime({
      pathname: '/admin/servers/sentry',
      search: '?error=tools_failed',
    });
    expect(await screen.findByText(toolsFailed)).toBeInTheDocument();
    expect(window.location.search).toBe('');
    await open('/admin/servers', 'MCP servers');
    await open('/admin/servers/sentry', 'sentry');
    expect(
      screen.getByRole('region', { name: 'Tools of sentry' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(toolsFailed)).toBeNull();

    // Row 8 - refresh (UC-E8): «Refreshing…» while the answer is held, then the counts and the new read
    const refreshAnswer = deferred();
    server.use(
      http.post(
        `${API}/api/admin/mcp-servers/:name/tools/refresh`,
        async () => {
          // Held, then answered by the store's handler.
          await refreshAnswer.promise;
        },
        { once: true },
      ),
    );
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Refresh list' }));
    expect(
      await screen.findByRole('button', { name: 'Refreshing…' }),
    ).toBeDisabled();
    refreshAnswer.resolve();
    expect(
      await screen.findByText('List refreshed: 1 new, 1 removed'),
    ).toBeInTheDocument();
    await expectSent(
      api,
      mark,
      [
        {
          method: 'POST',
          path: '/api/admin/mcp-servers/sentry/tools/refresh',
          body: null,
        },
      ],
      '/api/admin/mcp-servers/sentry',
    );
    const refreshedTools = ['Change: sentry: create_issue'];
    await waitFor(() => expect(toolGroups('sentry')).toEqual(refreshedTools));
    const newWarning =
      'Tools to review: 1. They are new, or the server has started to mark them as reading. Until you review them they count as changing, unless you set the class yourself: roles with the “Read only” level do not get them, and their calls ask for confirmation.';
    expect(screen.getByText(newWarning)).toBeInTheDocument();
    expect(
      screen.getByText('not reviewed — counts as changing'),
    ).toBeInTheDocument();

    // «Mark as reviewed» sends the one request and the warning goes with the new marks
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Mark as reviewed' }));
    await expectSent(
      api,
      mark,
      [
        {
          method: 'POST',
          path: '/api/admin/mcp-servers/sentry/tools/reviewed',
          body: null,
        },
      ],
      '/api/admin/mcp-servers/sentry',
    );
    await waitFor(() => expect(screen.queryByText(newWarning)).toBeNull());
    expect(screen.queryByText('not reviewed — counts as changing')).toBeNull();

    // Row 8: a failed check keeps the old tools and shows its bare reason
    server.use(
      http.post(
        `${API}/api/admin/mcp-servers/:name/tools/refresh`,
        () =>
          apiError(
            422,
            McpErrorCode.MCP_SERVER_CHECK_FAILED,
            'Server check failed',
            'unreachable',
          ),
        { once: true },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Refresh list' }));
    expect(
      await screen.findByText("the server doesn't respond at this address"),
    ).toBeInTheDocument();
    expect(toolGroups('sentry')).toEqual(refreshedTools);

    // Row 8: no administrator account - no error text, the tab goes to the same connect address, no request goes there
    server.use(
      http.post(
        `${API}/api/admin/mcp-servers/:name/tools/refresh`,
        () =>
          apiError(
            409,
            McpErrorCode.MCP_ACCOUNT_REQUIRED,
            'Connect your account first',
          ),
        { once: true },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Refresh list' }));
    await waitFor(() =>
      expect(view.assign).toHaveBeenCalledWith(connectAddress('sentry')),
    );
    expect(view.assign).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText("the server doesn't respond at this address"),
    ).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(connectRequests()).toEqual([]);

    // Row 6 - register a shared-token server: «Checking the server…» while the check runs
    await open('/admin/register-server', 'Registration');
    expect(screen.getByRole('radio', { name: 'Shared account' })).toBeChecked();
    await user.type(screen.getByLabelText('Name'), 'gitlab');
    await user.type(
      screen.getByLabelText('Address'),
      'https://gitlab.corp.example/mcp',
    );
    const token = 'glpat-shared-4Hk2mQz';
    await user.type(screen.getByLabelText('Access token'), token);
    const checkAnswer = deferred();
    server.use(
      http.post(
        `${API}/api/admin/mcp-servers`,
        async () => {
          await checkAnswer.promise;
          return apiError(
            422,
            McpErrorCode.MCP_SERVER_CHECK_FAILED,
            'Server check failed',
            'unauthorized',
          );
        },
        { once: true },
      ),
    );
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Register' }));
    expect(
      await screen.findByRole('button', { name: 'Checking the server…' }),
    ).toBeDisabled();
    checkAnswer.resolve();

    // Assert (row 6): the refusal with the registration's prefix, every field kept, the token only in its own field
    expect(
      await screen.findByText(
        "Couldn't register: the server didn't accept the access token",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('gitlab');
    expect(screen.getByLabelText('Address')).toHaveValue(
      'https://gitlab.corp.example/mcp',
    );
    expect(screen.getByRole('radio', { name: 'Shared account' })).toBeChecked();
    expect(screen.getByLabelText('Access token')).toHaveValue(token);
    expectNowhere(token, {
      exceptInput: 'Access token',
      spies: navigationSpies(),
    });

    // Act (row 6): the name is taken
    server.use(
      http.post(
        `${API}/api/admin/mcp-servers`,
        () =>
          apiError(
            409,
            McpErrorCode.MCP_SERVER_NAME_TAKEN,
            'Server name is taken',
          ),
        {
          once: true,
        },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Register' }));
    expect(
      await screen.findByText('A server with this name already exists'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByLabelText('Access token')).toHaveValue(token);
    expectNowhere(token, {
      exceptInput: 'Access token',
      spies: navigationSpies(),
    });
    // Nothing half-saved: the form stays, no page opened, no navigation
    expect(view.router.push).not.toHaveBeenCalled();
    expect(view.assign).toHaveBeenCalledTimes(1);

    // Act (row 6): another name is accepted
    await user.clear(screen.getByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'gitlab-prod');
    await user.click(screen.getByRole('button', { name: 'Register' }));
    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(
        '/admin/servers/gitlab-prod',
      ),
    );
    const sharedBody = {
      name: 'gitlab',
      url: 'https://gitlab.corp.example/mcp',
      mode: 'shared',
      sharedToken: token,
    };
    await waitFor(() =>
      expect(changesSince(api, mark)).toEqual([
        { method: 'POST', path: '/api/admin/mcp-servers', body: sharedBody },
        { method: 'POST', path: '/api/admin/mcp-servers', body: sharedBody },
        {
          method: 'POST',
          path: '/api/admin/mcp-servers',
          body: { ...sharedBody, name: 'gitlab-prod' },
        },
      ]),
    );
    await waitFor(() => expectNowhere(token, { spies: navigationSpies() }));

    // Row 7 - the server's page: name, address and mode are text with the hint, no field holds them
    await open('/admin/servers/gitlab-prod', 'gitlab-prod');
    expect(
      screen.getByText('https://gitlab.corp.example/mcp'),
    ).toBeInTheDocument();
    expect(screen.getByText('Shared account')).toBeInTheDocument();
    expect(
      screen.getByText(
        'To change the address or mode, delete the server and register it again.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryAllByRole('textbox')).toEqual([
      // the note is the page's one text field
      screen.getByLabelText('Note for agents'),
    ]);
    expect(screen.queryAllByRole('radio')).toEqual([]);
    expect(
      screen.queryByDisplayValue('https://gitlab.corp.example/mcp'),
    ).toBeNull();
    expect(screen.queryByDisplayValue('gitlab-prod')).toBeNull();
    expect(screen.getByText('Set')).toBeInTheDocument();
    expectNowhere(token, { spies: navigationSpies() });

    // Act (row 7): «Save» without a typed replacement is unavailable - no request, no read, no «saved» record
    mark = api.requests.length;
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(api.requests.slice(mark)).toEqual([]);
    expect(
      logRecords.filter((record) =>
        record.message.startsWith('admin: server token'),
      ),
    ).toEqual([]);

    // Act (row 7): a replacement refused by the check, then accepted
    const newToken = 'glpat-rotated-8Zr5VwK';
    await user.click(
      screen.getByRole('button', { name: 'Replace: Access token' }),
    );
    await user.type(screen.getByLabelText('Access token'), newToken);
    server.use(
      http.patch(
        `${API}/api/admin/mcp-servers/:name`,
        () =>
          apiError(
            422,
            McpErrorCode.MCP_SERVER_CHECK_FAILED,
            'Server check failed',
            'unauthorized',
          ),
        { once: true },
      ),
    );
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText(
        "Couldn't save: the server didn't accept the access token",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Access token')).toHaveValue(newToken);
    expectNowhere(newToken, {
      exceptInput: 'Access token',
      spies: navigationSpies(),
    });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const tokenSave = {
      method: 'PATCH',
      path: '/api/admin/mcp-servers/gitlab-prod',
      body: { sharedToken: newToken },
    };
    await expectSent(
      api,
      mark,
      [tokenSave, tokenSave],
      '/api/admin/mcp-servers/gitlab-prod',
    );
    expect(
      await screen.findByRole('button', { name: 'Replace: Access token' }),
    ).toBeInTheDocument();
    expectNowhere(newToken, { spies: navigationSpies() });
    expectNowhere(token, { spies: navigationSpies() });

    // Act (row 7): the switch «On» sends `{ enabled: false }` and stands as the new read says
    const enabledSwitch = screen.getByRole('switch', { name: 'On' });
    expect(enabledSwitch).toBeChecked();
    mark = api.requests.length;
    await user.click(enabledSwitch);
    await expectSent(
      api,
      mark,
      [
        {
          method: 'PATCH',
          path: '/api/admin/mcp-servers/gitlab-prod',
          body: { enabled: false },
        },
      ],
      '/api/admin/mcp-servers/gitlab-prod',
    );
    // The label beside the switch follows its position, like the badge in the header
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Off' })).not.toBeChecked(),
    );
    expect(screen.getAllByText('Off')).toHaveLength(2);

    // Row 7 - enabling a server still waiting for the administrator's account: `409 MCP_SERVER_INCOMPLETE` puts the switch back
    await open('/admin/servers/jira', 'jira');
    const jiraSwitch = screen.getByRole('switch', { name: 'Off' });
    expect(jiraSwitch).not.toBeChecked();
    server.use(
      http.patch(
        `${API}/api/admin/mcp-servers/:name`,
        () =>
          apiError(
            409,
            McpErrorCode.MCP_SERVER_INCOMPLETE,
            'Server has no tools yet',
          ),
        { once: true },
      ),
    );
    mark = api.requests.length;
    await user.click(jiraSwitch);
    const incomplete = await screen.findByText(
      "Can't turn on: connect your account and get the tool list first.",
    );
    expect(incomplete).toHaveAttribute('role', 'alert');
    await waitFor(() => expect(jiraSwitch).not.toBeChecked());
    await waitFor(() =>
      expect(changesSince(api, mark)).toEqual([
        {
          method: 'PATCH',
          path: '/api/admin/mcp-servers/jira',
          body: { enabled: true },
        },
      ]),
    );

    // Row 7 - delete: the confirmation sends ONE DELETE and opens the list
    await open('/admin/servers/gitlab-prod', 'gitlab-prod');
    mark = api.requests.length;
    await user.click(
      screen.getByRole('button', { name: 'Actions: gitlab-prod' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Delete the “gitlab-prod” server?',
    });
    expect(
      within(confirm).getByText(
        "Agents lose its tools at once. This can't be undone. Users' connected accounts on this server will be deleted.",
      ),
    ).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith('/admin/servers'),
    );
    await waitFor(() =>
      expect(changesSince(api, mark)).toEqual([
        {
          method: 'DELETE',
          path: '/api/admin/mcp-servers/gitlab-prod',
          body: null,
        },
      ]),
    );
    expect(await screen.findByText('Server deleted')).toBeInTheDocument();
    await open('/admin/servers', 'MCP servers');
    const afterDelete = await screen.findByRole('table', {
      name: 'MCP servers',
    });
    await waitFor(() =>
      expect(within(afterDelete).queryByText('gitlab-prod')).toBeNull(),
    );
    expect(within(afterDelete).getByText('sentry')).toBeInTheDocument();
  }, 120_000);

  it('INT-4 / access-levels UC-8: the role levels draft starts «Selected» from the previous level, counts and sends only the changed row, survives a tab switch and a refused save', async () => {
    // Arrange
    const { store, handlers } = adminBackend();
    const tool = (
      name: string,
      title: string,
      readOnly: boolean,
      enabled = true,
    ): LevelTool => ({ name, title, readOnly, enabled, isNew: false });
    store.levels.set(SRE, [
      {
        server: 'github',
        status: 'enabled',
        tools: [
          tool('create_issue', 'Create issue', false),
          tool('list_issues', 'List issues', true),
          tool('delete_issue', 'Delete issue', false),
        ],
        level: 'all',
        picked: [],
      },
      {
        server: 'jira',
        status: 'enabled',
        tools: [
          tool('search', 'Search', true),
          tool('create', 'Create', false),
        ],
        level: 'pick',
        picked: ['search', 'old_search'],
      },
      {
        server: 'notion',
        status: 'enabled',
        tools: [
          tool('page_read', 'Read page', true),
          tool('page_delete', 'Delete page', false, false),
        ],
        level: 'pick',
        picked: ['page_read', 'page_delete'],
      },
    ]);
    server.use(
      http.get(`${API}/api/auth/me`, () =>
        HttpResponse.json(currentUser({ isAdmin: true })),
      ),
      ...handlers,
    );
    const api = trackRequests(server);
    const user = userEvent.setup({ delay: null });
    const view = renderWithRuntime({
      pathname: `/admin/roles/${SRE}`,
      search: '?server=jira',
    });
    const editor = async (): Promise<HTMLElement> =>
      screen.findByRole('table', {
        name: 'Access of the SRE role to MCP servers',
      });
    const bar = (): HTMLElement =>
      screen.getByRole('region', { name: 'Saving' });
    let table = await editor();
    const levelOf = (name: string): HTMLElement =>
      within(table).getByRole('combobox', { name: `Access: ${name}` });

    // Assert (row 1): the linked row is expanded and focused; the orphan stays checked under «Not on the server»
    await waitFor(() => expect(levelOf('jira')).toHaveFocus());
    expect(
      within(table).getByRole('button', { name: 'Tools jira' }),
    ).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(table).getByText('Not on the server', { selector: 'p' }),
    ).toBeInTheDocument();
    expect(
      within(table).getByRole('checkbox', { name: 'old_search (old_search)' }),
    ).toBeChecked();
    expect(levelOf('jira')).toHaveTextContent('Selected');
    expect(rowCells(table, 'jira')[2]).toBe('1 of 2');

    // Act and assert (row 2): the switched-off tool of `notion` is checked and not counted
    await user.click(
      within(table).getByRole('button', { name: 'Tools notion' }),
    );
    const switchedOff = within(table).getByRole('checkbox', {
      name: 'Delete page (page_delete)',
    });
    expect(switchedOff).toBeChecked();
    expect(switchedOff).toHaveAccessibleDescription('off for everyone');
    expect(rowCells(table, 'notion')[2]).toBe('1 of 2');
    expect(bar()).toHaveTextContent('No changes');

    // Act (row 3): `github` to «Selected»; `jira` to «All» and back
    await chooseOption(user, table, 'Access: github', 'Selected');
    for (const name of [
      'Create issue (create_issue)',
      'Delete issue (delete_issue)',
    ])
      expect(within(table).getByRole('checkbox', { name })).toBeChecked();
    expect(rowCells(table, 'github')[2]).toBe('3 of 3');
    await chooseOption(user, table, 'Access: jira', 'All');
    expect(bar()).toHaveTextContent('Servers changed: 2');
    await chooseOption(user, table, 'Access: jira', 'Selected');

    // Assert (row 3): one change
    expect(bar()).toHaveTextContent('Servers changed: 1');

    // Act and assert (row 4): «Models» and back keep the change
    expect(
      screen.getByRole('tab', {
        name: /^Tools\s*has unsaved changes$/,
      }),
    ).toBeInTheDocument();
    await followLink(
      user,
      screen.getByRole('tab', { name: 'Models' }),
      view.setPathname,
    );
    expect(
      await screen.findByText("The role isn't allowed any model"),
    ).toBeInTheDocument();
    expect(view.router.push).not.toHaveBeenCalled();
    await followLink(
      user,
      screen.getByRole('tab', { name: /^Tools/ }),
      view.setPathname,
    );
    table = await editor();
    expect(levelOf('github')).toHaveTextContent('Selected');
    expect(bar()).toHaveTextContent('Servers changed: 1');

    // Act (row 5): the save is refused once
    server.use(
      http.put(
        `${API}/api/admin/roles/:id/levels`,
        () => apiError(500, 'INTERNAL', 'Internal error'),
        { once: true },
      ),
    );
    const mark = api.requests.length;
    await user.click(within(bar()).getByRole('button', { name: 'Save' }));

    // Assert (row 5): one PUT with the one changed row; the error above the bar, the change still on screen
    const sentRow = {
      method: 'PUT',
      path: `/api/admin/roles/${SRE}/levels`,
      body: {
        servers: [
          {
            server: 'github',
            level: 'pick',
            picked: ['create_issue', 'list_issues', 'delete_issue'],
          },
        ],
      },
    };
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't save: try again. No change was applied — they stayed on the screen.",
    );
    await waitFor(() => expect(changesSince(api, mark)).toEqual([sentRow]));
    expect(levelOf('github')).toHaveTextContent('Selected');
    expect(bar()).toHaveTextContent('Servers changed: 1');

    // Act and assert (row 5): the next save passes and the bar is clean
    await user.click(within(bar()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bar()).toHaveTextContent('Saved'));
    expect(changesSince(api, mark)).toEqual([sentRow, sentRow]);
    expect(levelOf('github')).toHaveTextContent('Selected');
  });

  it('INT-5 / access-levels ST-01, ST-02: a move to «Reads» is sent only after the confirmation; «Access» sends the changed roles only', async () => {
    // Arrange
    const { store, handlers } = adminBackend();
    store.sentryAccess = [
      {
        id: SRE,
        name: 'SRE',
        builtinKind: null,
        memberCount: 1,
        level: 'read',
        picked: [],
      },
    ];
    server.use(
      http.get(`${API}/api/auth/me`, () =>
        HttpResponse.json(currentUser({ isAdmin: true })),
      ),
      ...handlers,
    );
    const api = trackRequests(server);
    const user = userEvent.setup({ delay: null });
    const view = renderWithRuntime({ pathname: '/admin/servers/sentry' });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'sentry' }),
    ).toBeInTheDocument();
    const tools = screen.getByRole('region', { name: 'Tools of sentry' });
    let mark = api.requests.length;

    // Act (row 1): «Reads», then «Cancel»
    await chooseOption(user, tools, 'Class: Update issue', 'Reads');
    let confirm = await screen.findByRole('alertdialog', {
      name: 'Make “Update issue” a reading tool?',
    });
    expect(confirm).toHaveTextContent(
      'Its calls will go without the user’s confirmation, and roles with the “Read only” level get it from the agent’s next step.',
    );
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));

    // Assert (row 1): nothing sent, the class is still «Changes»
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(changesSince(api, mark)).toEqual([]);
    expect(
      within(tools).getByRole('combobox', { name: 'Class: Update issue' }),
    ).toHaveTextContent('Changes');

    // Act and assert (row 1): «Make reading» sends the one PATCH; the tool stays where it was, corrected
    await chooseOption(user, tools, 'Class: Update issue', 'Reads');
    confirm = await screen.findByRole('alertdialog', {
      name: 'Make “Update issue” a reading tool?',
    });
    await user.click(
      within(confirm).getByRole('button', { name: 'Make reading' }),
    );
    await waitFor(() =>
      expect(changesSince(api, mark)).toEqual([
        {
          method: 'PATCH',
          path: '/api/admin/mcp-servers/sentry/tools/update_issue',
          body: { readOnly: true },
        },
      ]),
    );
    expect(
      await within(tools).findByText('Now in the “Read” group'),
    ).toBeInTheDocument();
    expect(within(tools).getByText('corrected')).toBeInTheDocument();
    expect(within(tools).getByText('server: changes')).toBeInTheDocument();
    expect(toolGroups('sentry')).toEqual(['Change: sentry: update_issue']);

    // Act and assert (row 1): «Access» and back - the tab opens again with the saved class, the tool now in «Read»
    await followLink(
      user,
      screen.getByRole('tab', { name: 'Access' }),
      view.setPathname,
    );
    await screen.findByRole('table', { name: 'Roles with access to sentry' });
    await followLink(
      user,
      screen.getByRole('tab', { name: 'Tools' }),
      view.setPathname,
    );
    const reopened = await screen.findByRole('region', {
      name: 'Tools of sentry',
    });
    await user.click(
      within(reopened).getByRole('button', { name: 'Read: sentry' }),
    );
    expect(toolGroups('sentry')).toEqual([
      'Read: sentry: list_issues, update_issue',
    ]);
    expect(
      within(reopened).getByRole('combobox', { name: 'Class: Update issue' }),
    ).toHaveTextContent('Reads');
    expect(within(reopened).getByText('corrected')).toBeInTheDocument();
    expect(within(reopened).queryByText('Now in the “Read” group')).toBeNull();

    // Act (row 2): «Access», «Give roles access» -> «On-call» -> «Add (1)»
    await followLink(
      user,
      screen.getByRole('tab', { name: 'Access' }),
      view.setPathname,
    );
    const table = await screen.findByRole('table', {
      name: 'Roles with access to sentry',
    });
    expect(bodyRows(table)[0]).toContain(
      'Super administratorAll · levels are not set',
    );
    await user.click(screen.getByRole('button', { name: 'Give roles access' }));
    await user.click(await screen.findByRole('checkbox', { name: 'On-call' }));
    await user.click(screen.getByRole('button', { name: 'Add (1)' }));
    const bar = screen.getByRole('region', { name: 'Saving' });
    expect(bar).toHaveTextContent('Roles changed: 1');
    expect(
      within(table).getByRole('combobox', { name: 'Access of role On-call' }),
    ).toHaveTextContent('Read only');
    mark = api.requests.length;
    await user.click(within(bar).getByRole('button', { name: 'Save' }));

    // Assert (row 2): one PUT with the added role only
    await waitFor(() => expect(bar).toHaveTextContent('Saved'));
    expect(changesSince(api, mark)).toEqual([
      {
        method: 'PUT',
        path: '/api/admin/mcp-servers/sentry/access',
        body: { roles: [{ roleId: DUTY, level: 'read', picked: [] }] },
      },
    ]);
  });

  it('INT-6 / access-levels EA-01: a personal deny under «Selected» is shown at once, keeps the role as the source and is sent for the changed server only', async () => {
    // Arrange
    const { store, handlers } = adminBackend();
    store.levels.set(SRE, [
      {
        server: 'sentry',
        status: 'enabled',
        tools: [],
        level: 'all',
        picked: [],
      },
    ]);
    server.use(
      http.get(`${API}/api/auth/me`, () =>
        HttpResponse.json(currentUser({ isAdmin: true })),
      ),
      ...handlers,
    );
    const api = trackRequests(server);
    const user = userEvent.setup({ delay: null });
    renderWithRuntime({ pathname: `/admin/users/${ANYA}` });
    const table = await screen.findByRole('table', {
      name: 'Access of Anna Smith to MCP servers',
    });
    expect(rowCells(table, 'sentry').slice(2, 4)).toEqual([
      '2 of 2',
      'SRE — All',
    ]);

    // Act: personal «Selected» on `sentry`, then «Denied» for «Update issue»
    await chooseOption(user, table, 'Personal access: sentry', 'Selected');
    expect(
      within(table).getByRole('combobox', { name: 'Personal: Update issue' }),
    ).toHaveTextContent('—');
    await chooseOption(user, table, 'Personal: Update issue', 'Denied');

    // Assert: the deny shows at once; the other tool stays the role's
    expect(
      within(table).getByRole('combobox', { name: 'Personal: Update issue' }),
    ).toHaveAccessibleDescription('denied personally');
    await user.click(
      within(table).getByRole('button', { name: 'Read: sentry' }),
    );
    expect(
      within(table).getByRole('combobox', { name: 'Personal: List issues' }),
    ).toHaveAccessibleDescription(/^available\s*SRE$/);
    expect(rowCells(table, 'sentry').slice(2, 4)).toEqual([
      '1 of 2',
      'SRE — All · personally',
    ]);
    const bar = screen.getByRole('region', { name: 'Saving' });
    expect(bar).toHaveTextContent('Servers changed: 1');
    const mark = api.requests.length;
    await user.click(within(bar).getByRole('button', { name: 'Save' }));

    // Assert: one PUT with `sentry` and its deny mark
    await waitFor(() => expect(bar).toHaveTextContent('Saved'));
    expect(changesSince(api, mark)).toEqual([
      {
        method: 'PUT',
        path: `/api/admin/users/${ANYA}/levels`,
        body: {
          servers: [
            {
              server: 'sentry',
              level: 'pick',
              marks: [{ tool: 'update_issue', effect: 'deny' }],
            },
          ],
        },
      },
    ]);
  });
});
