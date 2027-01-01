import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import {
  CreateGrantBodySchema,
  CreateLocalUserBodySchema,
  CreateProviderBodySchema,
  IdentityErrorCode,
  McpErrorCode,
  RegisterMcpServerBodySchema,
  ResetPasswordBodySchema,
  SaveRoleLevelsBodySchema,
  SaveUserLevelsBodySchema,
  SetPersonalAdminBodySchema,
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
} from '@overture-os/contracts/testing';

import {
  changesSince,
  expectNowhere,
  isAdminRequest,
  trackRequests,
  withBody,
  type Sent,
  type TrackedRequests,
} from '@/test/admin-support';
import { apiError } from '@/test/api-error';
import {
  adminUserDetail,
  adminUserPage,
  adminUserSummary,
  deferred,
  grant,
  mcpServerView,
  providerSummary,
  providerView,
  roleDetail,
  roleSummary,
  signInSettings,
} from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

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
 * «Exactly the confirmed request»: since `from` the page sent exactly `sent` (method, path and body literally), and
 * afterwards read `reread` again.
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
      .map(({ id, name }) => ({ id, name }));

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

        for (const { server: name, level, marks } of body.servers) {
          store.personal.set(`${id}/${name}`, { level, marks });
        }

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
    http.get(`${API}/api/admin/mcp-servers/:name`, ({ params }) =>
      HttpResponse.json(serverOf(params.name)),
    ),
    // A tool's settings: `readOnly: null` returns the class to the server's mark.
    http.patch(
      `${API}/api/admin/mcp-servers/:name/tools/:tool`,
      ({ params, request }) =>
        withBody(request, UpdateMcpToolBodySchema, (body) => {
          const found = store.sentryTools.find(
            (entry) => entry.name === params.tool,
          );

          if (found === undefined) {
            return apiError(404, 'MCP_TOOL_NOT_FOUND', 'Tool not found');
          }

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
          if (options?.issuer !== undefined) {
            found.options.issuer = options.issuer;
          }
          if (options?.clientId !== undefined) {
            found.options.clientId = options.clientId;
          }
          if (options?.clientSecret !== undefined) {
            found.options.clientSecretSet = true;
          }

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
          if (enabled !== undefined) {
            found.status = enabled ? 'enabled' : 'disabled';
          }
          if (sharedToken !== undefined) found.sharedTokenSet = true;

          return HttpResponse.json(found);
        },
      ),
    ),
    // The server page reads «Access» with the role list on open: no role has access here.
    http.get(`${API}/api/admin/mcp-servers/:name/access`, ({ params }) => {
      const found = registered(params.name);
      return found === undefined
        ? serverNotFound()
        : HttpResponse.json(serverAccess(found, []));
    }),
    http.get(`${API}/api/admin/roles`, () => HttpResponse.json([])),
  ];

  return { store, handlers };
}

/** Each open group's name and the technical names of the tools it shows («Change: sentry: update_issue»). */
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

/** The panel rendered at `pathname`; `open` goes to another of its pages and waits for the page's title. */
function openPanel(pathname: string) {
  const view = renderWithRuntime({ pathname });

  return {
    view,
    navigationSpies: () => [view.router.push, view.router.replace, view.assign],
    open: async (path: string, title: string): Promise<void> => {
      view.setPathname(path);

      expect(
        await screen.findByRole('heading', { level: 1, name: title }),
      ).toBeInTheDocument();
    },
  };
}

describe('admin panel: web integration (jsdom + MSW)', () => {
  it('a non-administrator gets «No access» and sends no panel request; a 403 ADMIN_REQUIRED turns the open panel into «No access» in place', async () => {
    // Arrange: the panel's reads and the refused «Create role»
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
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

    // Not an administrator opens `/admin/roles`; `GET /api/auth/me` is held
    const userMe = deferred();

    server.use(
      http.get(`${API}/api/auth/me`, async () => {
        await userMe.promise;
        return HttpResponse.json(currentUser({ isAdmin: false }));
      }),
    );

    const userRequests = trackRequests(server);
    const userView = renderWithRuntime({ pathname: '/admin/roles' });

    await waitFor(() =>
      expect(userRequests.requests.map((request) => request.path)).toContain(
        '/api/auth/me',
      ),
    );

    expect(userRequests.adminCount()).toBe(0);

    // Act: `me` answers «not an administrator»
    userMe.resolve();

    // Assert: «No access» and no panel request
    expect(
      await screen.findByRole('heading', { level: 1, name: 'No access' }),
    ).toBeInTheDocument();

    expect(userRequests.adminCount()).toBe(0);
    userView.unmount();

    // An administrator on «Roles»
    server.use(
      http.get(`${API}/api/auth/me`, () =>
        HttpResponse.json(currentUser({ isAdmin: true })),
      ),
    );

    const administrator = trackRequests(server);
    renderWithRuntime({ pathname: '/admin/roles' });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Roles' }),
    ).toBeInTheDocument();

    expect(await screen.findByText('SRE')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create role' }));
    const dialog = await screen.findByRole('dialog', { name: 'New role' });
    await user.type(within(dialog).getByLabelText('Role name'), 'On-call');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    // Assert: the same address shows «No access»; no role is left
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

    // No panel request followed the 403; the dialog read the roles to copy from.
    expect(adminRequests(administrator)).toEqual([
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

  it('the admin right and a block are sent only after the confirmation, a deny carries no quota, and no password outlives its dialog', async () => {
    // Arrange: an administrator, the admin API as a store (Anna with «SRE» and «On-call», three roles, the rights of
    // «SRE», the registry with `jira` and `sentry`, the catalogue with Sonnet)
    const { handlers } = adminBackend();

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
    const { view, open, navigationSpies } = openPanel('/admin/users');
    let mark = 0;

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Users' }),
    ).toBeInTheDocument();

    expect(await screen.findByText('Anna Smith')).toBeInTheDocument();

    // Act: «Give personally» on her «Permissions»
    await open(`/admin/users/${ANYA}/rights`, 'Anna Smith');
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
    // A personal deny and a personal quota of Anna on her «Models»: a deny is sent as a deny, with no quota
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

    // Blocking: «Cancel» sends nothing; the confirmation sends one POST
    await open(`/admin/users/${ANYA}`, 'Anna Smith');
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

    confirm = await screen.findByRole('alertdialog', {
      name: 'Suspend Anna Smith?',
    });

    await user.click(within(confirm).getByRole('button', { name: 'Suspend' }));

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

    // The switch of «On-call» sends `{ isAdmin }`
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

    // A local account
    await open('/admin/users', 'Users');
    expect(await screen.findByText('Anna Smith')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    const accountDialog = await screen.findByRole('dialog', {
      name: 'New account',
    });

    await user.type(within(accountDialog).getByLabelText('Login'), 'boris');
    await user.type(within(accountDialog).getByLabelText('Name'), 'Bob Kim');

    await user.type(
      within(accountDialog).getByLabelText('Email'),
      'boris@corp.example',
    );

    const password = 'Kh7short-Start-2026';

    await user.type(
      within(accountDialog).getByLabelText('Initial password'),
      password,
    );

    mark = api.requests.length;

    await user.click(
      within(accountDialog).getByRole('button', { name: 'Create' }),
    );

    // Assert: one POST with the typed fields, the list read again, the toast names the login
    const accountBody = {
      login: 'boris',
      name: 'Bob Kim',
      email: 'boris@corp.example',
      password,
    };

    await expectSent(
      api,
      mark,
      [{ method: 'POST', path: '/api/admin/users', body: accountBody }],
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

    // The dialog opened again starts empty: the password did not outlive the dialog that sent it
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    const reopened = await screen.findByRole('dialog', {
      name: 'New account',
    });

    expect(within(reopened).getByLabelText('Initial password')).toHaveValue('');
    expect(within(reopened).getByLabelText('Login')).toHaveValue('');
    await user.click(within(reopened).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expectNowhere(password, { spies: navigationSpies() });

    // Password reset of that user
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

    // Assert: one PUT with the password, the notice, a new read; the password is nowhere afterwards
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

  it('session hours are sent as minutes, and a client secret or a shared token is never read back', async () => {
    // Arrange: an administrator, no providers yet, the default sign-in settings without an address, the registry with `jira`
    const { handlers } = signInBackend();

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
    const { view, open, navigationSpies } = openPanel('/admin/sign-in');
    let mark = 0;

    // «Sign-in»: the permanent password row comes first and is not from the response
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sign-in' }),
    ).toBeInTheDocument();

    // Sign-in settings: hours from the stored minutes, the page address while none is saved
    const address = await screen.findByLabelText('Overture OS public address');
    expect(address).toHaveValue('http://api.test');
    const idle = screen.getByLabelText('Without activity');
    expect(idle).toHaveValue('8');
    expect(screen.getByLabelText('Total since sign-in')).toHaveValue('24');

    // Act: the public address and 0,25 hours
    await user.clear(address);
    await user.type(address, 'https://overture-os.corp.example');
    await user.clear(idle);
    await user.type(idle, '0,25');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    // Assert: ONE PUT with both limits in minutes, then the fields show the new read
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

    // A new OIDC provider
    await open('/admin/sign-in/new', 'New provider');
    await user.click(screen.getByRole('radio', { name: 'OIDC' }));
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

    await open(`/admin/sign-in/${OKTA}`, 'Okta');

    // The client secret
    const secret = 'okta-secret-9f3K2xQ';
    await user.type(screen.getByLabelText('Issuer'), 'https://corp.okta.com');
    await user.type(screen.getByLabelText('Client ID'), 'overture-os-client');
    await user.type(screen.getByLabelText('Client secret'), secret);
    mark = api.requests.length;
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

    await expectSent(api, mark, [oktaSave], `/api/admin/providers/${OKTA}`);

    // Assert: «Set» with «Replace» and no input; the secret is nowhere
    expect(
      await screen.findByRole('button', { name: 'Replace: Client secret' }),
    ).toBeInTheDocument();

    expect(screen.getByText('Set')).toBeInTheDocument();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expectNowhere(secret, { spies: navigationSpies() });

    // Act: renaming without «Replace» sends no secret key at all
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

    // Act: «Replace» -> a new value -> «Save» sends it once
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

    // A reload of the provider's page reads «Set» and neither secret
    await open(`/admin/sign-in/${OKTA}`, 'Okta SSO');

    expect(
      await screen.findByRole('button', { name: 'Replace: Client secret' }),
    ).toBeInTheDocument();

    expect(screen.getByLabelText('Issuer')).toHaveValue(
      'https://corp.okta.com',
    );

    expectNowhere(replacement, { spies: navigationSpies() });
    expectNowhere(secret, { spies: navigationSpies() });

    // Register a shared-token server
    await open('/admin/register-server', 'Registration');
    await user.type(screen.getByLabelText('Name'), 'gitlab-prod');

    await user.type(
      screen.getByLabelText('Address'),
      'https://gitlab.corp.example/mcp',
    );

    const token = 'glpat-shared-4Hk2mQz';
    await user.type(screen.getByLabelText('Access token'), token);
    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Register' }));

    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(
        '/admin/servers/gitlab-prod',
      ),
    );

    const sharedBody = {
      name: 'gitlab-prod',
      url: 'https://gitlab.corp.example/mcp',
      mode: 'shared',
      sharedToken: token,
    };

    await waitFor(() =>
      expect(changesSince(api, mark)).toEqual([
        { method: 'POST', path: '/api/admin/mcp-servers', body: sharedBody },
      ]),
    );

    await waitFor(() => expectNowhere(token, { spies: navigationSpies() }));

    // The server's page holds no token
    await open('/admin/servers/gitlab-prod', 'gitlab-prod');

    expect(screen.getByText('Set')).toBeInTheDocument();
    expectNowhere(token, { spies: navigationSpies() });

    // Act: a replacement
    const newToken = 'glpat-rotated-8Zr5VwK';

    await user.click(
      screen.getByRole('button', { name: 'Replace: Access token' }),
    );

    await user.type(screen.getByLabelText('Access token'), newToken);

    mark = api.requests.length;
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const tokenSave = {
      method: 'PATCH',
      path: '/api/admin/mcp-servers/gitlab-prod',
      body: { sharedToken: newToken },
    };

    await expectSent(
      api,
      mark,
      [tokenSave],
      '/api/admin/mcp-servers/gitlab-prod',
    );

    expect(
      await screen.findByRole('button', { name: 'Replace: Access token' }),
    ).toBeInTheDocument();

    expectNowhere(newToken, { spies: navigationSpies() });
    expectNowhere(token, { spies: navigationSpies() });
  }, 120_000);

  it('the role levels draft starts «Selected» from the previous level, counts and sends only the changed row, survives a tab switch and a refused save, and a personal deny is sent for the changed server only', async () => {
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

    // Assert: the linked row is expanded and focused; the orphan stays checked under «Not on the server»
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

    // Act and assert: the switched-off tool of `notion` is checked and not counted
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

    // Act: `github` to «Selected»; `jira` to «All» and back
    await chooseOption(user, table, 'Access: github', 'Selected');

    for (const name of [
      'Create issue (create_issue)',
      'Delete issue (delete_issue)',
    ]) {
      expect(within(table).getByRole('checkbox', { name })).toBeChecked();
    }

    expect(rowCells(table, 'github')[2]).toBe('3 of 3');
    await chooseOption(user, table, 'Access: jira', 'All');
    expect(bar()).toHaveTextContent('Servers changed: 2');
    await chooseOption(user, table, 'Access: jira', 'Selected');

    // Assert: one change
    expect(bar()).toHaveTextContent('Servers changed: 1');

    // Act and assert: «Models» and back keep the change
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

    // Act: the save is refused once
    server.use(
      http.put(
        `${API}/api/admin/roles/:id/levels`,
        () => apiError(500, 'INTERNAL', 'Internal error'),
        { once: true },
      ),
    );

    const mark = api.requests.length;
    await user.click(within(bar()).getByRole('button', { name: 'Save' }));

    // Assert: one PUT with the one changed row; the error above the bar, the change still on screen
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

    // Act and assert: the next save passes and the bar is clean
    await user.click(within(bar()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bar()).toHaveTextContent('Saved'));
    expect(changesSince(api, mark)).toEqual([sentRow, sentRow]);
    expect(levelOf('github')).toHaveTextContent('Selected');

    // Act: a personal deny under «Selected» on a server the role has whole
    view.unmount();

    store.levels.set(SRE, [
      {
        server: 'sentry',
        status: 'enabled',
        tools: [],
        level: 'all',
        picked: [],
      },
    ]);

    renderWithRuntime({ pathname: `/admin/users/${ANYA}` });

    const access = await screen.findByRole('table', {
      name: 'Access of Anna Smith to MCP servers',
    });

    expect(rowCells(access, 'sentry').slice(2, 4)).toEqual([
      '2 of 2',
      'SRE — All',
    ]);

    // Act: personal «Selected» on `sentry`, then «Denied» for «Update issue»
    await chooseOption(user, access, 'Personal access: sentry', 'Selected');

    expect(
      within(access).getByRole('combobox', { name: 'Personal: Update issue' }),
    ).toHaveTextContent('—');

    await chooseOption(user, access, 'Personal: Update issue', 'Denied');

    // Assert: the deny shows at once; the other tool stays the role's
    expect(
      within(access).getByRole('combobox', { name: 'Personal: Update issue' }),
    ).toHaveAccessibleDescription('denied personally');

    await user.click(
      within(access).getByRole('button', { name: 'Read: sentry' }),
    );

    expect(
      within(access).getByRole('combobox', { name: 'Personal: List issues' }),
    ).toHaveAccessibleDescription(/^available\s*SRE$/);

    expect(rowCells(access, 'sentry').slice(2, 4)).toEqual([
      '1 of 2',
      'SRE — All · personally',
    ]);

    const saving = screen.getByRole('region', { name: 'Saving' });
    expect(saving).toHaveTextContent('Servers changed: 1');
    const denyMark = api.requests.length;
    await user.click(within(saving).getByRole('button', { name: 'Save' }));

    // Assert: one PUT with `sentry` and its deny mark
    await waitFor(() => expect(saving).toHaveTextContent('Saved'));

    expect(changesSince(api, denyMark)).toEqual([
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

  it('a move to «Reads» is sent only after the confirmation', async () => {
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
    renderWithRuntime({ pathname: '/admin/servers/sentry' });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'sentry' }),
    ).toBeInTheDocument();

    const tools = screen.getByRole('region', { name: 'Tools of sentry' });
    const mark = api.requests.length;

    // Act: «Reads», then «Cancel»
    await chooseOption(user, tools, 'Class: Update issue', 'Reads');

    let confirm = await screen.findByRole('alertdialog', {
      name: 'Make “Update issue” a reading tool?',
    });

    expect(confirm).toHaveTextContent(
      'Its calls will go without the user’s confirmation, and roles with the “Read only” level get it from the agent’s next step.',
    );

    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));

    // Assert: nothing sent, the class is still «Changes»
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(changesSince(api, mark)).toEqual([]);

    expect(
      within(tools).getByRole('combobox', { name: 'Class: Update issue' }),
    ).toHaveTextContent('Changes');

    // Act and assert: «Make reading» sends the one PATCH; the tool stays where it was, corrected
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
  });
});
