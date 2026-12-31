import { randomUUID } from 'node:crypto';
import request, { type Response, type Test } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createLatch } from '@overture-os/agents/testing';
import {
  AdminUserDetailSchema,
  AdminUserSummarySchema,
  CurrentUserSchema,
  ProviderButtonListSchema,
  ProviderViewSchema,
  RoleListSchema,
  RoleSummarySchema,
  SignInSettingsSchema,
  type HistoryEntry,
  type SignInError,
  type SignInSettings,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import { AccessService } from '../src/access/access.service';
import { IdentityDirectory } from '../src/identity/identity-directory';
import {
  frontendOrigin,
  SESSION_COOKIE,
} from '../src/identity/session/session-cookie';

import {
  allowRole,
  grantTo,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
  type RunRole,
} from './support/access';
import {
  chatApi,
  expectBody,
  expectError,
  expectRefusal,
  expectSignInRefused,
} from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import { desktopLogin, issueDesktopProof } from './support/desktop';
import { pointBuiltinsAt } from './support/library';
import {
  ageSession,
  apiOrigin,
  apiRequest,
  createUser as createUntrackedUser,
  seedSuperAdmin,
  sessionCookieOf,
  signInWithPassword,
  type Method,
  type Session,
} from './support/session';
import {
  startTestProvider,
  type ProviderAnswer,
  type TestProvider,
} from './support/test-provider';

/** The issuer the `google` provider type signs in at: the in-process one, known once it listens. */
const google = vi.hoisted(() => ({ issuer: '' }));

vi.mock('../src/identity/sign-in/google-issuer', () => ({
  get GOOGLE_ISSUER_URL() {
    return google.issuer;
  },
}));

/** Bound of one test; the requests settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** The default session limits (`SignInSettings`), which every test that changes them puts back. */
const DEFAULT_LIMITS = { idleMinutes: 480, absoluteMinutes: 1440 } as const;

/** the only routes open without a session, as `METHOD /path` of the router. */
const PUBLIC_ROUTES = [
  'GET /api/health',
  'GET /api/auth/providers',
  'POST /api/auth/password',
  'POST /api/auth/desktop/exchange',
  'GET /api/auth/sign-in/:providerId',
  'GET /api/auth/oauth/:providerId/callback',
  'POST /api/auth/sign-out',
] as const;

/** The platform's default chat model while the file runs (`useRunModels`), allowed to the users whose agents run by {@link agentsRole}. */
const DEFAULT_MODEL = runModel('identity-haiku');

/** The admin route rows 2 and 3 call as the user. */
const ADMIN_ROUTE = '/admin/settings/sign-in';

/** The one app, issuer and administrator of the file. */
let harness: TestApp;
let provider: TestProvider;
let admin: Session;
let agentsRole: RunRole | undefined;
/** Gives the built-in records their models back (`pointBuiltinsAt`). */
let restoreBuiltins: (() => Promise<void>) | undefined;
/** Gives the platform back its default models (`useRunModels`); run in `afterAll` before the run's rows go. */
let restoreModels: (() => Promise<void>) | undefined;

/** The users and providers this file created; `afterAll` deletes exactly these rows. */
const createdUserIds = new Set<string>();
const createdProviderIds = new Set<string>();

/** Remembers the user for the cleanup. */
function tracked<T extends { id: string }>(user: T): T {
  createdUserIds.add(user.id);
  return user;
}

/** `createUser` of support/session.ts, remembered for the cleanup. */
async function createUser(
  ...args: Parameters<typeof createUntrackedUser>
): Promise<Session> {
  return tracked(await createUntrackedUser(...args));
}

/** One route as the router holds it. */
interface RegisteredRoute {
  method: Method;
  /** With the `/api` prefix and the `:param` names, e.g. `/api/admin/users/:id`. */
  path: string;
}

/** The admin routes that answer every signed-in user: the user list, which sharing a record chooses its people from. */
const ADMIN_ROUTES_OPEN_TO_USERS = ['GET /api/admin/users'];

/** A layer of the Express 5 router; only route layers carry `route`. */
interface RouterLayer {
  route?: { path: string; methods: Record<string, boolean> };
}

const METHODS = new Set<string>(['get', 'post', 'patch', 'put', 'delete']);

function isMethod(method: string): method is Method {
  return METHODS.has(method);
}

/** Every route the app registered, read from its Express router. */
function registeredRoutes(): RegisteredRoute[] {
  const express = harness.app.getHttpAdapter().getInstance() as {
    router: { stack: RouterLayer[] };
  };

  return express.router.stack.flatMap(({ route }) =>
    route === undefined
      ? []
      : Object.keys(route.methods).map((method) => {
          if (!isMethod(method)) {
            throw new Error(
              `Route ${route.path} has method ${method} the walk does not know`,
            );
          }

          return { method, path: route.path };
        }),
  );
}

function routeKey(route: RegisteredRoute): string {
  return `${route.method.toUpperCase()} ${route.path}`;
}

/** The route's path under `/api` with every path parameter replaced by a random UUID. */
function concretePath(route: RegisteredRoute): string {
  return route.path
    .replace(/^\/api/, '')
    .replaceAll(/:\w+/g, () => randomUUID());
}

/** One history entry as the line the expectation reads. */
function entryLine(entry: HistoryEntry): string {
  if (entry.kind === 'model_answer') {
    return `model_answer: ${entry.content.toolCalls.map((call) => call.tool).join(', ')}`;
  }

  return entry.kind === 'event'
    ? `event: ${entry.content.event} ${entry.content.reason}`
    : entry.kind;
}

/** A request under `/api` with the session cookie (or none) and the given `Origin` (`undefined` = no header). */
function requestWithOrigin(
  session: Session | null,
  method: Method,
  path: string,
  origin: string | undefined,
  body: object,
): Promise<Response> {
  const test = request(apiOrigin(harness.app))[method](`/api${path}`);
  if (session !== null) test.set('cookie', session.cookie);
  if (origin !== undefined) test.set('origin', origin);

  return test.send(body);
}

async function countUsers(): Promise<number> {
  const { rows } = await harness.pool.query<{ count: string }>(
    'SELECT count(*) FROM app.identity_users',
  );

  return Number(rows[0]?.count);
}

/** One `app.audit_events` row as the assertions read it. */
interface AuditRow {
  kind: string;
  actor: string;
  objectType: string | null;
  objectId: string | null;
  before: unknown;
  after: unknown;
  outcome: string;
  reason: string | null;
  at: Date;
}

/** The audit rows of `kind` written by `actor`, oldest first. */
async function auditRows(kind: string, actor: string): Promise<AuditRow[]> {
  const { rows } = await harness.pool.query<AuditRow>(
    `SELECT kind, actor, object_type AS "objectType", object_id AS "objectId", before, after, outcome, reason, at
       FROM app.audit_events WHERE kind = $1 AND actor = $2 ORDER BY at, id`,
    [kind, actor],
  );

  return rows;
}

function getSettings(): Promise<SignInSettings> {
  return expectBody(
    apiRequest(harness.app, admin, 'get', ADMIN_ROUTE),
    200,
    SignInSettingsSchema,
  );
}

function putSettings(body: object): Promise<Response> {
  return apiRequest(harness.app, admin, 'put', ADMIN_ROUTE, body);
}

/** Every cookie a response set, as one `Cookie` header value. */
function cookiesOf(response: Response): string {
  // Typed as one string, but node gives `set-cookie` as a list.
  const setCookie: string | string[] | undefined =
    response.headers['set-cookie'];

  return [setCookie ?? []]
    .flat()
    .map((header) => header.split(';')[0])
    .join('; ');
}

/** A request of the administrator under `/admin/providers`. */
type ProviderAdminRequest = (
  method: Method,
  path: string,
  body?: object,
) => Promise<Response>;

const providerAdminRequest: ProviderAdminRequest = (method, path, body) =>
  apiRequest(harness.app, admin, method, `/admin/providers${path}`, body);

/**
 * Runs `work` with an enabled `google` provider (its issuer is the test issuer) and the public URL set to
 * this app's address, so the provider redirects back here; then disables the provider and puts the
 * settings back (rule 11 of the plan: no enabled provider and the developer's own settings are left).
 * Every provider administration call goes through `providerAdmin`, so a caller can collect the answers.
 */
async function withGoogleProvider(
  work: (providerId: string) => Promise<void>,
  providerAdmin: ProviderAdminRequest = providerAdminRequest,
): Promise<void> {
  const previous = await getSettings();

  const limits = {
    idleMinutes: previous.idleMinutes,
    absoluteMinutes: previous.absoluteMinutes,
  };

  let providerId: string | undefined;

  try {
    await expectBody(
      putSettings({ publicUrl: apiOrigin(harness.app), ...limits }),
      200,
      SignInSettingsSchema,
    );

    const created = await expectBody(
      providerAdmin('post', '', {
        type: 'google',
        name: `e2e-google-${randomUUID()}`,
        options: {
          clientId: `e2e-client-${randomUUID()}`,
          clientSecret: `e2e-secret-${randomUUID()}`,
        },
      }),
      201,
      ProviderViewSchema,
    );

    providerId = created.id;
    createdProviderIds.add(created.id);

    await expectBody(
      providerAdmin('patch', `/${providerId}`, { enabled: true }),
      200,
      ProviderViewSchema,
    );

    await work(providerId);
  } finally {
    if (providerId !== undefined) {
      await expectBody(
        providerAdmin('patch', `/${providerId}`, { enabled: false }),
        200,
        ProviderViewSchema,
      );
    }

    await expectBody(
      putSettings({ publicUrl: previous.publicUrl, ...limits }),
      200,
      SignInSettingsSchema,
    );
  }
}

/** A browser that went to the provider and is about to come back. */
interface AtProvider {
  /** The callback URL the issuer redirected to; its `state` names the sign-in request. */
  callback: URL;
  /** The `aos_login` cookie the start set, as a `Cookie` header value. */
  loginCookie: string;
}

/** The start of a provider sign-in (302 with the `aos_login` cookie) and the issuer answering `answer`. */
async function goToProvider(
  providerId: string,
  answer: ProviderAnswer,
  next = '/',
): Promise<AtProvider> {
  const started = await apiRequest(
    harness.app,
    null,
    'get',
    `/auth/sign-in/${providerId}?next=${encodeURIComponent(next)}`,
  );

  expect(started.status).toBe(302);

  const callback = await provider.authorize(
    String(started.headers.location),
    answer,
  );

  return { callback, loginCookie: cookiesOf(started) };
}

/** The browser's return to the callback, with `cookie` or with no cookie at all (another browser). */
function returnFromProvider(
  { callback }: AtProvider,
  cookie: string | undefined,
): Test {
  const test = request(callback.origin).get(
    `${callback.pathname}${callback.search}`,
  );

  return cookie === undefined ? test : test.set('cookie', cookie);
}

/**
 * One sign-in through the provider as a browser makes it: the start sets the `aos_login` cookie and
 * redirects to the issuer, the issuer answers with `answer`, the callback carries the cookie back,
 * sets the session cookie and redirects to `next` on the web.
 */
async function signInThroughProvider(
  providerId: string,
  answer: ProviderAnswer,
  next = '/',
): Promise<Session> {
  const atProvider = await goToProvider(providerId, answer, next);
  const returned = await returnFromProvider(atProvider, atProvider.loginCookie);
  expect(returned.status).toBe(302);
  expect(returned.headers.location).toBe(`${frontendOrigin()}${next}`);
  const cookie = sessionCookieOf(returned.headers['set-cookie']);

  const me = await expectBody(
    apiRequest(harness.app, { cookie }, 'get', '/auth/me'),
    200,
    CurrentUserSchema,
  );

  return tracked({ id: me.id, cookie });
}

/** The `app` tables and their text columns (json and arrays read as text) that hold any of `values`. */
async function textColumnsHolding(
  values: readonly string[],
): Promise<string[]> {
  const { rows: columns } = await harness.pool.query<{
    table: string;
    column: string;
  }>(
    `SELECT table_name AS "table", column_name AS "column"
       FROM information_schema.columns
      WHERE table_schema = 'app'
        AND udt_name IN ('text', 'varchar', 'bpchar', 'json', 'jsonb', '_text', '_varchar')
      ORDER BY table_name, column_name`,
  );

  const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
  const holding: string[] = [];

  for (const { table, column } of columns) {
    const { rows } = await harness.pool.query<{ found: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM app.${quote(table)} AS stored, unnest($1::text[]) AS searched(needle)
          WHERE strpos(stored.${quote(column)}::text, searched.needle) > 0
       ) AS found`,
      [values],
    );

    if (rows[0]?.found) holding.push(`${table}.${column}`);
  }

  return holding;
}

/** Fails unless a provider sign-in answer sends the browser to `/login` with `reason` and opens no session. */
function expectProviderRefusal(
  answer: Response,
  providerId: string,
  reason: SignInError,
): void {
  expect(answer.status).toBe(302);

  expect(answer.headers.location).toBe(
    `${frontendOrigin()}/login?error=${reason}&provider=${providerId}`,
  );

  expect(
    cookiesOf(answer)
      .split('; ')
      .filter((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`)),
  ).toEqual([]);
}

/** How many session rows the user has, live or ended. */
async function sessionRowsOf(userId: string): Promise<number> {
  const { rows } = await harness.pool.query<{ count: string }>(
    'SELECT count(*) FROM app.identity_sessions WHERE user_id = $1',
    [userId],
  );

  return Number(rows[0]?.count);
}

/** The administrator's view of one user, roles included. */
function userDetail(userId: string) {
  return expectBody(
    apiRequest(harness.app, admin, 'get', `/admin/users/${userId}`),
    200,
    AdminUserDetailSchema,
  );
}

/** The sign-in buttons (`GET /api/auth/providers`, no session) of the given providers only, in their order. */
async function buttonsOf(providerIds: readonly string[]) {
  const buttons = await expectBody(
    apiRequest(harness.app, null, 'get', '/auth/providers'),
    200,
    ProviderButtonListSchema,
  );

  return buttons.filter((button) => providerIds.includes(button.id));
}

describe('enterprise-access / identity - integration (real AppModule + real Postgres + in-process OIDC issuer)', () => {
  beforeAll(async () => {
    provider = await startTestProvider();
    google.issuer = provider.issuer;

    harness = await createTestApp({
      workers: true,
      captureLog: true,
    });

    admin = tracked(
      await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`),
    );

    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });

    agentsRole = await allowRole(harness.app, admin, {
      name: 'identity-agents',
      models: [DEFAULT_MODEL],
      servers: [],
    });

    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, DEFAULT_MODEL);
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    try {
      await restoreBuiltins?.();
      await restoreModels?.();
    } finally {
      if (harness !== undefined) {
        await removeRunRows(harness.pool, {
          models: [DEFAULT_MODEL],
          roles: agentsRole === undefined ? [] : [agentsRole.id],
        });
      }

      // Only the rows this run made: their sessions, role assignments and sign-in requests go by cascade.
      await harness?.pool.query(
        'DELETE FROM app.identity_users WHERE id = ANY($1::uuid[])',
        [[...createdUserIds]],
      );

      await harness?.pool.query(
        'DELETE FROM app.identity_providers WHERE id = ANY($1::uuid[])',
        [[...createdProviderIds]],
      );

      await harness?.close();
      await provider?.close();
    }
  }, TEST_TIMEOUT_MS);

  it(
    'every route is closed without a valid session, Origin or right, the open ones are exactly the documented ones, an assigned admin role takes effect at once, and shortened session limits reach open sessions',
    async () => {
      const { app, pool } = harness;

      // Row 1 - Given: the router's own route list; When: each closed route is called with no cookie and with
      // only `x-user-id`; Then: 401 AUTH_REQUIRED, and all open routes are registered.
      const routes = registeredRoutes();
      const publicKeys: readonly string[] = PUBLIC_ROUTES;

      expect(
        routes
          .map(routeKey)
          .filter((key) => publicKeys.includes(key))
          .sort(),
      ).toEqual([...PUBLIC_ROUTES].sort());

      const closedRoutes = routes.filter(
        (route) => !publicKeys.includes(routeKey(route)),
      );

      expect(closedRoutes.map(routeKey)).toEqual(
        expect.arrayContaining([
          'GET /api/auth/me',
          'GET /api/threads',
          'PUT /api/admin/settings/sign-in',
        ]),
      );

      const leaks: string[] = [];

      for (const route of closedRoutes) {
        const path = concretePath(route);

        const answers = [
          await apiRequest(app, null, route.method, path),
          await apiRequest(app, null, route.method, path).set(
            'x-user-id',
            admin.id,
          ),
        ];

        for (const answer of answers) {
          const errorCode = (answer.body as { errorCode?: unknown }).errorCode;
          if (answer.status !== 401 || errorCode !== 'AUTH_REQUIRED') {
            leaks.push(
              `${routeKey(route)} -> ${answer.status} ${String(errorCode)}`,
            );
          }
        }
      }

      expect(leaks).toEqual([]);

      // Row 1 - the open routes answer without a session, and none of them creates an account
      const usersBefore = await countUsers();
      expect((await apiRequest(app, null, 'get', '/health')).status).toBe(200);

      expect(
        (await apiRequest(app, null, 'get', '/auth/providers')).status,
      ).toBe(200);

      await expectRefusal(
        apiRequest(app, null, 'post', '/auth/password', {
          login: `e2e-nobody-${randomUUID()}`,
          password: 'e2e-password-12',
        }),
        401,
        'INVALID_CREDENTIALS',
      );

      const unknownProvider = randomUUID();

      const started = await apiRequest(
        app,
        null,
        'get',
        `/auth/sign-in/${unknownProvider}`,
      );

      expect(started.status).toBe(302);

      expect(started.headers.location).toBe(
        `${frontendOrigin()}/login?error=provider_unavailable&provider=${unknownProvider}`,
      );

      const returned = await apiRequest(
        app,
        null,
        'get',
        `/auth/oauth/${unknownProvider}/callback?code=c&state=s`,
      );

      expect(returned.status).toBe(302);

      expect(returned.headers.location).toBe(
        `${frontendOrigin()}/login?error=failed&provider=${unknownProvider}`,
      );

      expect(await countUsers()).toBe(usersBefore);

      // Row 2 - Given: a user without the right; When: he calls an @AdminOnly route;
      // Then: 403 ADMIN_REQUIRED and an `access_denied` audit row with him and the route
      const user = await createUser(app, admin);

      await expectRefusal(
        apiRequest(app, user, 'get', ADMIN_ROUTE),
        403,
        'ADMIN_REQUIRED',
      );

      expect(await auditRows('access_denied', user.id)).toEqual([
        expect.objectContaining({
          objectType: 'route',
          objectId: `GET /api${ADMIN_ROUTE}`,
          outcome: 'rejected',
          reason: 'admin_required',
        }),
      ]);

      // And: so does every closed `/api/admin/**` route of the router's list but the ones open to every user
      const openToUser: string[] = [];

      for (const route of closedRoutes.filter(({ path }) =>
        path.startsWith('/api/admin/'),
      )) {
        const answer = await apiRequest(
          app,
          user,
          route.method,
          concretePath(route),
        );

        const errorCode = (answer.body as { errorCode?: unknown }).errorCode;
        if (answer.status !== 403 || errorCode !== 'ADMIN_REQUIRED') {
          openToUser.push(routeKey(route));
        }
      }

      expect(openToUser).toEqual(ADMIN_ROUTES_OPEN_TO_USERS);

      // Row 3 - Given: a role with the admin right; When: the administrator assigns it and
      // then takes it away; Then: the same cookie gets 200, then 403 again, and each change is audited
      const role = await expectBody(
        apiRequest(app, admin, 'post', '/admin/roles', {
          name: `e2e-admins-${randomUUID()}`,
        }),
        201,
        RoleSummarySchema,
      );

      const roleRef = { id: role.id, name: role.name };

      try {
        await expectBody(
          apiRequest(app, admin, 'patch', `/admin/roles/${role.id}`, {
            isAdmin: true,
          }),
          200,
          RoleSummarySchema,
        );

        const assigned = await expectBody(
          apiRequest(
            app,
            admin,
            'put',
            `/admin/users/${user.id}/roles/${role.id}`,
          ),
          200,
          AdminUserDetailSchema,
        );

        expect(assigned.adminRight).toEqual({
          personal: false,
          roles: [roleRef],
        });

        // 2 (the identity half): the rights check reads the assignment at its next call, no cache.
        const directory = app.get(IdentityDirectory);
        expect((await directory.viewerOf(user.id)).roleIds).toContain(role.id);

        await expectBody(
          apiRequest(app, user, 'get', ADMIN_ROUTE),
          200,
          SignInSettingsSchema,
        );

        await expectBody(
          apiRequest(
            app,
            admin,
            'delete',
            `/admin/users/${user.id}/roles/${role.id}`,
          ),
          200,
          AdminUserDetailSchema,
        );

        await expectRefusal(
          apiRequest(app, user, 'get', ADMIN_ROUTE),
          403,
          'ADMIN_REQUIRED',
        );

        expect((await directory.viewerOf(user.id)).roleIds).not.toContain(
          role.id,
        );

        // The user's creation is an `admin_change` on him too, with no `before`.
        const roleChanges = (await auditRows('admin_change', admin.id)).filter(
          (row) =>
            row.objectType === 'user' &&
            row.objectId === user.id &&
            row.before !== null,
        );

        expect(roleChanges).toEqual([
          expect.objectContaining({
            before: { roles: [] },
            after: { roles: [roleRef] },
            outcome: 'ok',
            at: expect.any(Date),
          }),
          expect.objectContaining({
            before: { roles: [roleRef] },
            after: { roles: [] },
            outcome: 'ok',
            at: expect.any(Date),
          }),
        ]);
      } finally {
        expect(
          (await apiRequest(app, admin, 'delete', `/admin/roles/${role.id}`))
            .status,
        ).toBe(204);
      }

      // Row 4 - Given: a valid cookie; When: a changing request comes with a foreign, an empty or no
      // `Origin`; Then: 403 ORIGIN_REJECTED and nothing is created
      const refusedRole = `e2e-cross-site-${randomUUID()}`;

      for (const origin of ['https://evil.example', '', undefined]) {
        await expectRefusal(
          requestWithOrigin(admin, 'post', '/admin/roles', origin, {
            name: refusedRole,
          }),
          403,
          'ORIGIN_REJECTED',
        );
      }

      const roles = await expectBody(
        apiRequest(app, admin, 'get', '/admin/roles'),
        200,
        RoleListSchema,
      );

      expect(roles.map((listed) => listed.name)).not.toContain(refusedRole);

      // Row 4 (login CSRF) - Given: no cookie and valid credentials; When: a foreign page posts them to
      // the open sign-in; Then: 403 ORIGIN_REJECTED and no session is opened
      const credentials = {
        login: `e2e-csrf-${randomUUID()}`,
        password: 'e2e-password-12',
      };

      const target = await createUser(app, admin, credentials);

      const forged = await requestWithOrigin(
        null,
        'post',
        '/auth/password',
        'https://evil.example',
        credentials,
      );

      await expectRefusal(forged, 403, 'ORIGIN_REJECTED');
      expect(forged.headers['set-cookie']).toBeUndefined();

      const { rows: targetSessions } = await pool.query(
        'SELECT 1 FROM app.identity_sessions WHERE user_id = $1',
        [target.id],
      );

      expect(targetSessions).toHaveLength(1);

      // Row 5 - Given: a signed-in user; When: he signs out; Then: his old cookie gets 401
      // AUTH_REQUIRED; a sign-out without a session is still 204
      const leaving = await createUser(app, admin);

      expect(
        (await apiRequest(app, leaving, 'post', '/auth/sign-out')).status,
      ).toBe(204);

      await expectRefusal(
        apiRequest(app, leaving, 'get', '/auth/me'),
        401,
        'AUTH_REQUIRED',
      );

      expect(
        (await apiRequest(app, null, 'post', '/auth/sign-out')).status,
      ).toBe(204);

      // Row 6 - Given: the default limits and sessions moved past each of them; Then: 401 AUTH_REQUIRED, while
      // a session within both limits still works
      expect(await getSettings()).toMatchObject(DEFAULT_LIMITS);
      const pastAbsolute = await createUser(app, admin);
      const pastIdle = await createUser(app, admin);
      const withinLimits = await createUser(app, admin);

      await ageSession(pool, pastAbsolute.cookie, {
        createdMinutesAgo: 1441,
        lastSeenMinutesAgo: 1,
      });

      await ageSession(pool, pastIdle.cookie, {
        createdMinutesAgo: 600,
        lastSeenMinutesAgo: 481,
      });

      await ageSession(pool, withinLimits.cookie, {
        createdMinutesAgo: 1430,
        lastSeenMinutesAgo: 470,
      });

      await expectRefusal(
        apiRequest(app, pastAbsolute, 'get', '/auth/me'),
        401,
        'AUTH_REQUIRED',
      );

      await expectRefusal(
        apiRequest(app, pastIdle, 'get', '/auth/me'),
        401,
        'AUTH_REQUIRED',
      );

      await expectBody(
        apiRequest(app, withinLimits, 'get', '/auth/me'),
        200,
        CurrentUserSchema,
      );

      // Row 7 - Given: Anna's session opened 2 h ago, last request 1 h ago; When: the
      // administrator shortens the limits to 30 / 61 min; Then: her next request is refused without a restart
      const previous = await getSettings();
      const anya = await createUser(app, admin, { name: 'Anna' });
      const anyaAge = { createdMinutesAgo: 120, lastSeenMinutesAgo: 60 };
      await ageSession(pool, anya.cookie, anyaAge);

      await expectBody(
        apiRequest(app, anya, 'get', '/auth/me'),
        200,
        CurrentUserSchema,
      );

      // The check above recorded a fresh request time (her only session): move it back.
      const { rows: seen } = await pool.query<{ fresh: boolean }>(
        `SELECT last_seen_at > now() - interval '5 minutes' AS fresh
           FROM app.identity_sessions WHERE user_id = $1`,
        [anya.id],
      );

      expect(seen).toEqual([{ fresh: true }]);
      await ageSession(pool, anya.cookie, anyaAge);

      try {
        const shortened = {
          publicUrl: previous.publicUrl,
          idleMinutes: 30,
          absoluteMinutes: 61,
        };

        const saved = await expectBody(
          putSettings(shortened),
          200,
          SignInSettingsSchema,
        );

        expect(saved).toMatchObject(shortened);

        const settingsChanges = (
          await auditRows('admin_change', admin.id)
        ).filter((row) => row.objectType === 'sign_in_settings');

        expect(settingsChanges.at(-1)).toMatchObject({
          before: { publicUrl: previous.publicUrl, ...DEFAULT_LIMITS },
          after: shortened,
          outcome: 'ok',
        });

        await expectRefusal(
          apiRequest(app, anya, 'get', '/auth/me'),
          401,
          'AUTH_REQUIRED',
        );

        await expectRefusal(
          putSettings({ ...shortened, idleMinutes: 2000 }),
          400,
          'VALIDATION_FAILED',
        );

        expect(await getSettings()).toMatchObject({
          idleMinutes: 30,
          absoluteMinutes: 61,
        });
      } finally {
        // Rule 11 of the plan: the developer's database keeps its own settings.
        await expectBody(
          putSettings({ publicUrl: previous.publicUrl, ...DEFAULT_LIMITS }),
          200,
          SignInSettingsSchema,
        );
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'exchanges a desktop code once for the confirmed account and signs out independently of the browser',
    async () => {
      const { app, pool } = harness;
      const web = await createUser(app, admin);

      const authorize = (session: Pick<Session, 'cookie'>) =>
        apiRequest(
          app,
          session,
          'post',
          '/auth/desktop/authorize',
          desktopLogin(web.id),
        );

      const issue = () => issueDesktopProof(app, web, randomUUID());
      const path = '/auth/desktop/exchange';

      const exchange = (body: object) =>
        apiRequest(app, null, 'post', path, body);

      const refused = async (body: object) => {
        const response = await exchange(body);
        await expectRefusal(response, 401, 'AUTH_REQUIRED');
        expect(response.headers['set-cookie']).toBeUndefined();
      };

      await expectRefusal(authorize(admin), 409, 'ACCOUNT_CHANGED');
      const proof = await issue();
      expect(proof.redirectUri).toBe('http://127.0.0.1:49152/callback');

      await expectRefusal(
        requestWithOrigin(null, 'post', path, undefined, proof),
        403,
        'ORIGIN_REJECTED',
      );

      await refused({
        ...proof,
        redirectUri: 'http://127.0.0.1:49153/callback',
      });

      await refused({ ...proof, verifier: 'w'.repeat(43) });
      const opened = await exchange(proof);
      expect(opened.status).toBe(204);
      const desktop = { cookie: sessionCookieOf(opened.headers['set-cookie']) };
      await refused(proof);
      await expectRefusal(authorize(desktop), 401, 'AUTH_REQUIRED');

      const me = (session: Pick<Session, 'cookie'>) =>
        apiRequest(app, session, 'get', '/auth/me');

      expect((await expectBody(me(desktop), 200, CurrentUserSchema)).id).toBe(
        web.id,
      );

      expect(
        (await apiRequest(app, desktop, 'post', '/auth/sign-out')).status,
      ).toBe(204);

      await expectRefusal(me(desktop), 401, 'AUTH_REQUIRED');

      expect((await expectBody(me(web), 200, CurrentUserSchema)).id).toBe(
        web.id,
      );

      const expired = await issue();

      await pool.query(
        'UPDATE app.identity_login_requests SET expires_at = now() WHERE user_id = $1',
        [web.id],
      );

      await refused(expired);
      const blocked = await issue();

      const changeStatus = (action: 'block' | 'unblock') =>
        apiRequest(app, admin, 'post', `/admin/users/${web.id}/${action}`);

      expect((await changeStatus('block')).status).toBe(200);
      await refused(blocked);
      expect((await changeStatus('unblock')).status).toBe(200);
      await refused(blocked);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "the administrator creates, resets and blocks a user and each takes effect at once - one error for every bad credential, no model call after the agent's next check once blocked, no password left anywhere",
    async () => {
      const { app } = harness;
      const login = `e2e-boris-${randomUUID()}`;
      const email = `${login}@example.test`;
      const initialPassword = `boris-initial-${randomUUID()}`;
      const changedPassword = `boris-changed-${randomUUID()}`;
      const resetPassword = `boris-reset-${randomUUID()}`;
      const wrongPassword = `boris-wrong-${randomUUID()}`;
      const unknownLogin = `e2e-nobody-${randomUUID()}`;

      // Row 1 - Given: the administrator creates Boris with an initial password;
      // Then: a local account without roles, and Boris signs in to his own name and email
      const created = await expectBody(
        apiRequest(app, admin, 'post', '/admin/users', {
          login,
          name: 'Boris',
          email,
          password: initialPassword,
        }),
        201,
        AdminUserSummarySchema,
      );

      expect(created).toMatchObject({
        login,
        name: 'Boris',
        email,
        status: 'active',
        roles: [],
      });

      createdUserIds.add(created.id);
      const boris = await signInWithPassword(app, login, initialPassword);

      const me = await expectBody(
        apiRequest(app, boris, 'get', '/auth/me'),
        200,
        CurrentUserSchema,
      );

      expect(me).toEqual({
        id: created.id,
        email,
        name: 'Boris',
        isAdmin: false,
        hasPassword: true,
        language: null,
        trainOwn: false,
        trainingCapUsd: expect.any(Number),
        managePlugins: false,
        notificationLevel: 'all',
        theme: null,
        organizationTheme: 'graphite',
        timeZone: null,
        maxFileMb: 20,
        createdAt: expect.any(String),
        newsSeenId: null,
        tourDone: false,
        assistant: { threadId: expect.any(String), name: null },
      });

      expect(me.id.startsWith('system:')).toBe(false);

      // Row 2 - When: an unknown login and Boris with a wrong password;
      // Then: the same 401 INVALID_CREDENTIALS body, and each attempt is audited with its real reason
      const unknownBefore = (await auditRows('sign_in_rejected', 'system'))
        .length;

      const unknownAnswer = await apiRequest(
        app,
        null,
        'post',
        '/auth/password',
        { login: unknownLogin, password: initialPassword },
      );

      const wrongAnswer = await apiRequest(
        app,
        null,
        'post',
        '/auth/password',
        {
          login,
          password: wrongPassword,
        },
      );

      await expectRefusal(unknownAnswer, 401, 'INVALID_CREDENTIALS');
      expect(wrongAnswer.status).toBe(401);
      expect(wrongAnswer.body).toEqual(unknownAnswer.body);

      expect(
        (await auditRows('sign_in_rejected', 'system')).slice(unknownBefore),
      ).toEqual([
        expect.objectContaining({
          after: { method: 'password' },
          outcome: 'rejected',
          reason: 'unknown_login',
          at: expect.any(Date),
        }),
      ]);

      expect(await auditRows('sign_in_rejected', boris.id)).toEqual([
        expect.objectContaining({
          objectType: 'user',
          objectId: boris.id,
          after: { method: 'password' },
          outcome: 'rejected',
          reason: 'wrong_password',
          at: expect.any(Date),
        }),
      ]);

      // Row 3 - a wrong current password changes nothing; a provider-only user has
      // no password to change; the right one changes it, his other session stays, and only the new one signs in
      await expect(
        expectError(
          apiRequest(app, boris, 'post', '/auth/password/change', {
            currentPassword: wrongPassword,
            newPassword: changedPassword,
          }),
          400,
        ),
      ).resolves.toMatchObject({
        errorCode: 'VALIDATION_FAILED',
        reason: 'wrong_current_password',
      });

      await expectSignInRefused(
        harness.app,
        login,
        changedPassword,
        'INVALID_CREDENTIALS',
      );

      const borisElsewhere = await signInWithPassword(
        app,
        login,
        initialPassword,
      );

      await withGoogleProvider(async (providerId) => {
        const providerOnly = await signInThroughProvider(providerId, {
          email: `e2e-provider-only-${randomUUID()}@example.test`,
          name: 'Provider Only',
        });

        await expect(
          expectError(
            apiRequest(app, providerOnly, 'post', '/auth/password/change', {
              currentPassword: wrongPassword,
              newPassword: changedPassword,
            }),
            400,
          ),
        ).resolves.toMatchObject({
          errorCode: 'VALIDATION_FAILED',
          reason: 'not_local_account',
        });
      });

      expect(
        (
          await apiRequest(app, boris, 'post', '/auth/password/change', {
            currentPassword: initialPassword,
            newPassword: changedPassword,
          })
        ).status,
      ).toBe(204);

      await expectBody(
        apiRequest(app, borisElsewhere, 'get', '/auth/me'),
        200,
        CurrentUserSchema,
      );

      await expectSignInRefused(
        harness.app,
        login,
        initialPassword,
        'INVALID_CREDENTIALS',
      );

      const borisChanged = await signInWithPassword(
        app,
        login,
        changedPassword,
      );

      // Row 4 - When: the administrator resets the password; Then: every open session of
      // Boris ends, the old password is refused and the new one signs in
      expect(
        (
          await apiRequest(
            app,
            admin,
            'put',
            `/admin/users/${boris.id}/password`,
            {
              password: resetPassword,
            },
          )
        ).status,
      ).toBe(204);

      for (const session of [boris, borisElsewhere, borisChanged]) {
        await expectRefusal(
          apiRequest(app, session, 'get', '/auth/me'),
          401,
          'AUTH_REQUIRED',
        );
      }

      await expectSignInRefused(
        harness.app,
        login,
        changedPassword,
        'INVALID_CREDENTIALS',
      );

      const borisWorking = await signInWithPassword(app, login, resetPassword);

      // Row 5 - Given: Boris's agent is holding a model call (the latch); When: the
      // administrator blocks him; Then: his session is refused at once, the held call finishes, and the
      // agent's next call (a tool call) is refused by the base-agent check: no further model call, no tool
      // run, the agent fails with `owner_disabled`
      await agentsRole?.add(boris);
      harness.model.completeText({ text: 'Boris conversation' });
      const task = `INT-2: Boris's task ${randomUUID()}`;
      const modelHeld = createLatch();

      const chatScript = harness.model.script(
        { task },
        [
          {
            calls: [
              {
                tool: 'start_agent',
                args: {
                  agent: 'general-purpose',
                  description: 'INT-2 helper',
                  prompt: 'INT-2: never started',
                },
              },
            ],
            latch: modelHeld,
          },
        ],
        { thereafter: { text: 'INT-2: a model call after the block' } },
      );

      const borisChat = chatApi(app, borisWorking);
      const thread = await borisChat.createThread();

      try {
        await borisChat.send(thread.id, task);
        await modelHeld.reached();
        const rootId = (await borisChat.history(thread.id)).chat.rootAgentId;
        if (rootId === null) {
          throw new Error('the conversation row did not get the root id');
        }

        const modelCallsAtBlock = harness.model.calls.length;

        const blocked = await expectBody(
          apiRequest(app, admin, 'post', `/admin/users/${boris.id}/block`),
          200,
          AdminUserSummarySchema,
        );

        expect(blocked).toMatchObject({ id: boris.id, status: 'disabled' });

        const statusChanges = (
          await auditRows('admin_change', admin.id)
        ).filter((row) => row.objectId === boris.id && row.before !== null);

        expect(statusChanges.at(-1)).toMatchObject({
          objectType: 'user',
          before: { status: 'active' },
          after: { status: 'disabled', sessionsEnded: true },
          outcome: 'ok',
        });

        await expectRefusal(
          apiRequest(app, borisWorking, 'get', '/auth/me'),
          401,
          'ACCOUNT_DISABLED',
        );

        // The call in flight finishes only now, after the block.
        modelHeld.open();

        const failed = await waitFor(
          () => harness.agents.sessions.get(rootId, boris.id),
          (agent) => agent.status !== 'working',
          "Boris's agent to end after the block",
        );

        expect([failed.status, failed.failureReason]).toEqual([
          'failed',
          'owner_disabled',
        ]);

        expect(chatScript.calls).toHaveLength(1);
        expect(harness.model.calls).toHaveLength(modelCallsAtBlock);

        // an owner nobody knows - no such user, or an id left by the old stub - is refused
        // by the same check as the blocked one
        for (const unknownOwner of [randomUUID(), 'dev-user']) {
          await expect(
            app.get(AccessService).tools(unknownOwner),
          ).resolves.toEqual({
            kind: 'owner_disabled',
          });
        }
      } finally {
        modelHeld.open();
      }

      // Row 6 (password half) - the right password of the blocked Boris -> ACCOUNT_DISABLED; a wrong
      // one -> INVALID_CREDENTIALS (his status is not told to someone without the password)
      await expectSignInRefused(
        harness.app,
        login,
        resetPassword,
        'ACCOUNT_DISABLED',
      );

      await expectSignInRefused(
        harness.app,
        login,
        wrongPassword,
        'INVALID_CREDENTIALS',
      );

      // Row 7 - When: the administrator unblocks him; Then: nothing is revived (old cookie, failed
      // agent), and after a new sign-in his conversation is there with the agent's `owner_disabled` end
      const unblocked = await expectBody(
        apiRequest(app, admin, 'post', `/admin/users/${boris.id}/unblock`),
        200,
        AdminUserSummarySchema,
      );

      expect(unblocked.status).toBe('active');

      await expectRefusal(
        apiRequest(app, borisWorking, 'get', '/auth/me'),
        401,
        'AUTH_REQUIRED',
      );

      const borisBack = chatApi(
        app,
        await signInWithPassword(app, login, resetPassword),
      );

      expect(
        (await borisBack.listThreads()).threads.map((listed) => listed.id),
      ).toContain(thread.id);

      const afterBlock = await borisBack.history(thread.id);

      expect([
        afterBlock.chat.status,
        afterBlock.chat.failureReason,
        afterBlock.agents,
      ]).toEqual(['failed', 'owner_disabled', []]);

      expect(afterBlock.entries.map(entryLine)).toEqual([
        'task',
        'model_answer: start_agent',
        'event: failed owner_disabled',
      ]);

      expect(chatScript.calls).toHaveLength(1);

      // Row 8 - no password used above is in any text column of an `app` table, in the audit or
      // in the log; the stored value is an argon2id hash, and create, reset and change audit no value
      const passwords = [
        initialPassword,
        changedPassword,
        resetPassword,
        wrongPassword,
      ];

      // The scan does find a value that is stored: Boris's login.
      expect(await textColumnsHolding([login])).toContain(
        'identity_users.login',
      );

      expect(await textColumnsHolding(passwords)).toEqual([]);

      expect(
        harness.log.filter((line) =>
          passwords.some((password) => line.includes(password)),
        ),
      ).toEqual([]);

      const { rows: stored } = await harness.pool.query<{
        passwordHash: string;
      }>(
        'SELECT password_hash AS "passwordHash" FROM app.identity_users WHERE id = $1',
        [boris.id],
      );

      expect(stored[0]?.passwordHash.startsWith('$argon2id$')).toBe(true);

      const passwordChanges = (
        await auditRows('admin_change', admin.id)
      ).filter(
        (row) =>
          row.objectId === boris.id &&
          (row.after as { password?: unknown } | null)?.password !== undefined,
      );

      expect(passwordChanges).toEqual([
        expect.objectContaining({
          before: null,
          after: expect.objectContaining({ password: 'password_changed' }),
        }),
        expect.objectContaining({
          before: null,
          after: { password: 'password_changed', sessionsEnded: true },
        }),
      ]);

      expect(await auditRows('password_changed', boris.id)).toEqual([
        expect.objectContaining({
          objectId: boris.id,
          before: null,
          after: null,
          outcome: 'ok',
        }),
      ]);

      expect(await auditRows('password_reset', admin.id)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ objectId: boris.id, outcome: 'ok' }),
        ]),
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a valid ID token from `google` or `oidc` opens one session on the one account of that email and leaves its roles alone, every replayed, foreign, expired, email-less or disabled attempt opens none and is audited, and no provider secret leaks',
    async () => {
      const { app, pool } = harness;
      // Every provider secret of this file starts with the mark (`withGoogleProvider` too), so one needle finds any.
      const SECRET_MARK = 'e2e-secret-';
      const firstSecret = `${SECRET_MARK}okta-1-${randomUUID()}`;
      const secondSecret = `${SECRET_MARK}okta-2-${randomUUID()}`;
      const firstClientId = `e2e-okta-client-${randomUUID()}`;
      const secondClientId = `e2e-okta-client-${randomUUID()}`;
      const oktaName = `e2e-Okta-${randomUUID()}`;

      /** Every answer of the provider administration (`withGoogleProvider` too), for the secrets scan (row 12). */
      const adminAnswers: Response[] = [];

      const providerAdmin: ProviderAdminRequest = async (
        method,
        path,
        body,
      ) => {
        const answer = await providerAdminRequest(method, path, body);
        adminAnswers.push(answer);
        return answer;
      };

      /** The sessions provider sign-ins opened, for the token scan (row 12). */
      const providerSessions: Session[] = [];

      const signIn = async (
        ...args: Parameters<typeof signInThroughProvider>
      ): Promise<Session> => {
        const session = await signInThroughProvider(...args);
        providerSessions.push(session);
        return session;
      };

      /** The `sign_in_rejected` rows written without a user for one provider. */
      const anonymousRejections = async (providerId: string) =>
        (await auditRows('sign_in_rejected', 'system')).filter(
          (row) =>
            (row.after as { providerId?: unknown } | null)?.providerId ===
            providerId,
        );

      // Rule 11 of the plan: the developer's own settings come back at the end.
      const previous = await getSettings();

      const limits = {
        idleMinutes: previous.idleMinutes,
        absoluteMinutes: previous.absoluteMinutes,
      };

      let oktaId: string | undefined;

      try {
        await expectBody(
          putSettings({ publicUrl: null, ...limits }),
          200,
          SignInSettingsSchema,
        );

        const okta = await expectBody(
          providerAdmin('post', '', { type: 'oidc', name: oktaName }),
          201,
          ProviderViewSchema,
        );

        oktaId = okta.id;
        createdProviderIds.add(okta.id);
        expect((await getSettings()).publicUrl).toBe(frontendOrigin());

        expect(okta).toEqual({
          id: okta.id,
          type: 'oidc',
          name: oktaName,
          enabled: false,
          complete: false,
          options: { clientId: null, issuer: null, clientSecretSet: false },
          providerData: {
            redirectUri: `${frontendOrigin()}/api/auth/oauth/${okta.id}/callback`,
            scopes: 'openid email profile',
          },
        });

        await expectRefusal(
          providerAdmin('patch', `/${okta.id}`, { enabled: true }),
          409,
          'PROVIDER_INCOMPLETE',
        );

        await expect(
          expectError(
            providerAdmin('patch', `/${okta.id}`, {
              options: {
                issuer: `${provider.issuer}/not-served`,
                clientId: firstClientId,
                clientSecret: firstSecret,
              },
            }),
            422,
          ),
        ).resolves.toMatchObject({
          errorCode: 'PROVIDER_CHECK_FAILED',
          reason: 'unreachable',
        });

        const unchanged = await expectBody(
          providerAdmin('get', `/${okta.id}`),
          200,
          ProviderViewSchema,
        );

        expect(unchanged.options).toEqual({
          clientId: null,
          issuer: null,
          clientSecretSet: false,
        });

        const configured = await expectBody(
          providerAdmin('patch', `/${okta.id}`, {
            options: {
              issuer: provider.issuer,
              clientId: firstClientId,
              clientSecret: firstSecret,
            },
          }),
          200,
          ProviderViewSchema,
        );

        expect(configured).toMatchObject({
          enabled: false,
          complete: true,
          options: {
            issuer: provider.issuer,
            clientId: firstClientId,
            clientSecretSet: true,
          },
        });

        // Row 2 - a disabled provider has no button; once enabled, the buttons are the enabled
        // ones in creation order with the administrator's names
        expect(await buttonsOf([okta.id])).toEqual([]);

        await expectBody(
          providerAdmin('patch', `/${okta.id}`, { enabled: true }),
          200,
          ProviderViewSchema,
        );

        await withGoogleProvider(async (googleId) => {
          const google = await expectBody(
            providerAdmin('get', `/${googleId}`),
            200,
            ProviderViewSchema,
          );

          expect(await buttonsOf([okta.id, googleId])).toEqual([
            { id: okta.id, name: oktaName, type: 'oidc' },
            { id: googleId, name: google.name, type: 'google' },
          ]);

          // Row 3 - When: a first-time email signs in through
          // either type, with or without a `groups` claim; Then: a session on a new account with the token's
          // name and email, a server UUID, no roles and no admin right, and a `sign_in` audit row
          // The test issuer takes the answer in a request header, so the claims are ASCII.
          const next = '/chat?from=int-3';

          const firstSignIns: { providerId: string; groups?: unknown }[] = [
            { providerId: googleId, groups: 'Super-administrators' },
            {
              providerId: okta.id,
              groups: ['overture-os-admins', 'Administrators'],
            },
            { providerId: okta.id },
          ];

          for (const { providerId, groups } of firstSignIns) {
            const email = `e2e-first-${randomUUID()}@example.test`;

            const newcomer = await signIn(
              providerId,
              { email, name: 'New User', groups },
              next,
            );

            expect(newcomer.id.startsWith('system:')).toBe(false);

            await expect(
              expectBody(
                apiRequest(app, newcomer, 'get', '/auth/me'),
                200,
                CurrentUserSchema,
              ),
            ).resolves.toEqual({
              id: newcomer.id,
              email,
              name: 'New User',
              isAdmin: false,
              hasPassword: false,
              language: null,
              trainOwn: false,
              trainingCapUsd: expect.any(Number),
              managePlugins: false,
              notificationLevel: 'all',
              theme: null,
              organizationTheme: 'graphite',
              timeZone: null,
              maxFileMb: 20,
              createdAt: expect.any(String),
              newsSeenId: null,
              tourDone: false,
              assistant: { threadId: expect.any(String), name: null },
            });

            expect(await userDetail(newcomer.id)).toMatchObject({
              login: null,
              status: 'active',
              roles: [],
              adminRight: { personal: false, roles: [] },
            });

            expect(await auditRows('sign_in', newcomer.id)).toEqual([
              expect.objectContaining({
                after: { method: 'provider', providerId },
                outcome: 'ok',
                at: expect.any(Date),
              }),
            ]);
          }

          // The last sign-in went through «Okta»: its token call carried the settings saved in row 1.
          expect(provider.tokenCalls.at(-1)).toEqual({
            clientId: firstClientId,
            clientSecret: firstSecret,
          });

          // Row 4 - Given: Anna's local account with a role and a conversation; When: she signs in
          // through `google` and through `oidc` (the email in capitals); Then: the same account, the same
          // conversations, and the role the administrator gave is still hers
          const anyaEmail = `anna-${randomUUID()}@company.ru`;

          const anyaLocal = await createUser(app, admin, {
            name: 'Anna',
            email: anyaEmail,
          });

          // A conversation exists from its first message, which needs a right on the chat's model: a personal one
          await grantTo(
            app,
            admin,
            { userId: anyaLocal.id },
            {
              effect: 'allow',
              target: { kind: 'model', model: DEFAULT_MODEL },
            },
          );

          const anyaFirst = 'INT-3 row 4: the first message of Anna';

          harness.model.script({ task: anyaFirst }, [], {
            thereafter: { text: 'INT-3 row 4: an answer' },
          });

          const anyaThread = await chatApi(app, anyaLocal).createThread();
          await chatApi(app, anyaLocal).send(anyaThread.id, anyaFirst);

          const role = await expectBody(
            apiRequest(app, admin, 'post', '/admin/roles', {
              name: `e2e-analysts-${randomUUID()}`,
            }),
            201,
            RoleSummarySchema,
          );

          try {
            await expectBody(
              apiRequest(
                app,
                admin,
                'put',
                `/admin/users/${anyaLocal.id}/roles/${role.id}`,
              ),
              200,
              AdminUserDetailSchema,
            );

            const throughProviders = [
              [googleId, anyaEmail],
              [okta.id, anyaEmail.toUpperCase()],
            ] as const;

            for (const [providerId, email] of throughProviders) {
              const anya = await signIn(providerId, { email, name: 'Anya' });
              expect(anya.id).toBe(anyaLocal.id);

              expect(
                (await chatApi(app, anya).listThreads()).threads.map(
                  (listed) => listed.id,
                ),
              ).toContain(anyaThread.id);

              expect((await userDetail(anya.id)).roles).toEqual([
                { id: role.id, name: role.name },
              ]);
            }
          } finally {
            expect(
              (
                await apiRequest(
                  app,
                  admin,
                  'delete',
                  `/admin/roles/${role.id}`,
                )
              ).status,
            ).toBe(204);
          }

          // Row 5 - the accepted callback replayed -> `failed`, and no second session
          const accepted = await goToProvider(okta.id, {
            email: `e2e-replay-${randomUUID()}@example.test`,
            name: 'Replay',
          });

          const firstReturn = await returnFromProvider(
            accepted,
            accepted.loginCookie,
          );

          expect(firstReturn.status).toBe(302);

          const replayCookie = sessionCookieOf(
            firstReturn.headers['set-cookie'],
          );

          const replayer = await expectBody(
            apiRequest(app, { cookie: replayCookie }, 'get', '/auth/me'),
            200,
            CurrentUserSchema,
          );

          providerSessions.push(
            tracked({ id: replayer.id, cookie: replayCookie }),
          );

          expectProviderRefusal(
            await returnFromProvider(accepted, accepted.loginCookie),
            okta.id,
            'failed',
          );

          expect(await sessionRowsOf(replayer.id)).toBe(1);

          // Row 6 - the callback without the `aos_login` cookie (another browser) -> `failed`
          const usersBefore = await countUsers();

          const foreign = await goToProvider(okta.id, {
            email: `e2e-foreign-${randomUUID()}@example.test`,
            name: 'Foreign Browser',
          });

          expectProviderRefusal(
            await returnFromProvider(foreign, undefined),
            okta.id,
            'failed',
          );

          // Row 7 - a sign-in request older than 10 minutes (its row moved back) -> `failed`
          const stale = await goToProvider(okta.id, {
            email: `e2e-stale-${randomUUID()}@example.test`,
            name: 'Stale Request',
          });

          const moved = await pool.query(
            `UPDATE app.identity_login_requests
                SET created_at = now() - interval '11 minutes',
                    expires_at = now() - interval '1 minute'
              WHERE state = $1`,
            [stale.callback.searchParams.get('state')],
          );

          expect(moved.rowCount).toBe(1);

          expectProviderRefusal(
            await returnFromProvider(stale, stale.loginCookie),
            okta.id,
            'failed',
          );

          // Row 8 - an ID token without an email -> `no_email`, and no account was made by rows 6-8
          const noEmail = await goToProvider(okta.id, { name: 'No Email' });

          expectProviderRefusal(
            await returnFromProvider(noEmail, noEmail.loginCookie),
            okta.id,
            'no_email',
          );

          // An email the provider says nobody confirmed opens nobody's account: the replayer's own email -> `no_email`
          const unconfirmed = await goToProvider(okta.id, {
            email: replayer.email,
            emailVerified: false,
            name: 'Unconfirmed Email',
          });

          expectProviderRefusal(
            await returnFromProvider(unconfirmed, unconfirmed.loginCookie),
            okta.id,
            'no_email',
          );

          expect(await sessionRowsOf(replayer.id)).toBe(1);
          expect(await countUsers()).toBe(usersBefore);

          // each refusal is audited with the method, the provider, the time and the reason, and nothing else
          expect(await anonymousRejections(okta.id)).toEqual(
            ['failed', 'failed', 'failed', 'no_email', 'no_email'].map(
              (reason) =>
                expect.objectContaining({
                  after: { method: 'provider', providerId: okta.id },
                  outcome: 'rejected',
                  reason,
                  at: expect.any(Date),
                }),
            ),
          );

          // Row 9 - the provider switched off after its button was shown: the button goes, and the
          // old sign-in link -> `provider_unavailable`
          await expectBody(
            providerAdmin('patch', `/${googleId}`, { enabled: false }),
            200,
            ProviderViewSchema,
          );

          expect(await buttonsOf([okta.id, googleId])).toEqual([
            { id: okta.id, name: oktaName, type: 'oidc' },
          ]);

          expectProviderRefusal(
            await apiRequest(app, null, 'get', `/auth/sign-in/${googleId}`),
            googleId,
            'provider_unavailable',
          );

          expect(await anonymousRejections(googleId)).toEqual([
            expect.objectContaining({
              after: { method: 'provider', providerId: googleId },
              outcome: 'rejected',
              reason: 'provider_unavailable',
            }),
          ]);

          // Row 10 (provider half) - a user blocked before he signs in, with a normal ID token
          // -> `account_disabled`, no session, the refusal audited on him
          const blockedEmail = `e2e-blocked-${randomUUID()}@example.test`;

          const blocked = await createUser(app, admin, {
            email: blockedEmail,
          });

          await expect(
            expectBody(
              apiRequest(
                app,
                admin,
                'post',
                `/admin/users/${blocked.id}/block`,
              ),
              200,
              AdminUserSummarySchema,
            ),
          ).resolves.toMatchObject({ status: 'disabled' });

          const blockedSessions = await sessionRowsOf(blocked.id);

          const blockedAtProvider = await goToProvider(okta.id, {
            email: blockedEmail,
            name: 'Blocked',
          });

          expectProviderRefusal(
            await returnFromProvider(
              blockedAtProvider,
              blockedAtProvider.loginCookie,
            ),
            okta.id,
            'account_disabled',
          );

          expect(await sessionRowsOf(blocked.id)).toBe(blockedSessions);

          expect(await auditRows('sign_in_rejected', blocked.id)).toEqual([
            expect.objectContaining({
              objectType: 'user',
              objectId: blocked.id,
              after: { method: 'provider', providerId: okta.id },
              outcome: 'rejected',
              reason: 'account_disabled',
              at: expect.any(Date),
            }),
          ]);

          // Row 11 - When: the administrator replaces the secret and the client id of
          // «Okta»; Then: the next sign-in uses the new ones without a restart, and the audit marks the
          // secret as changed without its value
          const edited = await expectBody(
            providerAdmin('patch', `/${okta.id}`, {
              options: { clientId: secondClientId, clientSecret: secondSecret },
            }),
            200,
            ProviderViewSchema,
          );

          expect(edited).toMatchObject({
            enabled: true,
            complete: true,
            options: {
              issuer: provider.issuer,
              clientId: secondClientId,
              clientSecretSet: true,
            },
          });

          await signIn(okta.id, {
            email: `e2e-after-edit-${randomUUID()}@example.test`,
            name: 'After Edit',
          });

          expect(provider.tokenCalls.at(-1)).toEqual({
            clientId: secondClientId,
            clientSecret: secondSecret,
          });

          const oktaChanges = (
            await auditRows('admin_change', admin.id)
          ).filter(
            (row) => row.objectType === 'provider' && row.objectId === okta.id,
          );

          expect(oktaChanges.at(-1)).toMatchObject({
            before: { clientId: firstClientId },
            after: { clientId: secondClientId, clientSecret: 'secret_changed' },
            outcome: 'ok',
          });
        }, providerAdmin);

        // Row 12 - no provider secret in any answer of the provider administration
        // or in the log, and no session token in the log; the scan does find the secrets where they are
        // kept as they are and nowhere else - the audit included - and the tokens nowhere (hashes only)
        const holdsSecret = (text: string) => text.includes(SECRET_MARK);

        expect(
          adminAnswers
            .filter((answer) =>
              holdsSecret(
                JSON.stringify({ headers: answer.headers, text: answer.text }),
              ),
            )
            .map((answer) => answer.status),
        ).toEqual([]);

        const tokens = providerSessions.map((session) =>
          session.cookie.slice(`${SESSION_COOKIE}=`.length),
        );

        expect(
          harness.log.filter(
            (line) =>
              holdsSecret(line) || tokens.some((token) => line.includes(token)),
          ),
        ).toEqual([]);

        expect(await textColumnsHolding([SECRET_MARK, ...tokens])).toEqual([
          'identity_providers.options',
        ]);
      } finally {
        // Rule 11 of the plan: no provider of this test stays enabled, and the public URL is put back.
        if (oktaId !== undefined) {
          await expectBody(
            apiRequest(app, admin, 'patch', `/admin/providers/${oktaId}`, {
              enabled: false,
            }),
            200,
            ProviderViewSchema,
          );
        }

        await expectBody(
          putSettings({ publicUrl: previous.publicUrl, ...limits }),
          200,
          SignInSettingsSchema,
        );
      }
    },
    TEST_TIMEOUT_MS,
  );
});
