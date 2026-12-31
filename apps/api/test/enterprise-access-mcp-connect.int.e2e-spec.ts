import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  AGENTS_CONNECT_CONFIRMATION,
  ApiErrorSchema,
  McpConnectionSchema,
  McpServerViewSchema,
  McpToolViewSchema,
  RefreshMcpToolsResponseSchema,
  RoleSummarySchema,
  SignInSettingsSchema,
  type ConversationView,
  type HistoryEntry,
  type McpConnection,
  type SignInSettings,
} from '@overture-os/contracts';
import { createDatabase, type DatabaseConnection } from '@overture-os/db';
import { databaseUrl, waitFor } from '@overture-os/db/testing';
import { FIXTURE_SHARED_TOKEN } from '@overture-os/mcp-fixture';

import { frontendOrigin } from '../src/identity/session/session-cookie';

import {
  grantTo,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import { chatApi, expectBody } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import { pointBuiltinsAt } from './support/library';
import {
  authorize,
  beginConnect,
  returnTo,
  type OAuthReturn,
} from './support/mcp-browser';
import { BACKOFFICE_SERVER, LOGS_SERVER, runName } from './support/mcp-servers';
import {
  apiOrigin,
  apiRequest,
  createUser,
  insertUser,
  seedSuperAdmin,
  signInWithPassword,
  type Method,
  type Session,
} from './support/session';

/** Bound of the case; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 180_000;
const PASSWORD = 'e2e-password-12';
/** The model of the built-in records (`pointBuiltinsAt`): a model of the run, allowed to Anna (row 11a runs her chat). */
const DEFAULT_MODEL = runModel('mcp-connect-haiku');
/** Row 8: a second `oauth` server at the same fixture path, waiting for its administrator's account. */
const SECOND_OAUTH_SERVER = runName('backoffice-second');
/** Row 5: a name the registry does not hold. */
const UNKNOWN_SERVER = runName('nobody');
/** Row 2: rejected registrations; none of them may leave a row. */
const UNREACHABLE_SERVER = runName('unreachable');
const WRONG_TOKEN_SERVER = runName('logs-wrong-token');
const NO_OAUTH_SERVER = runName('logs-oauth');

/** Deletes every server this case names; the servers take their accounts with them. */
const deleteRunServers = (pool: DatabaseConnection['pool']) =>
  pool.query('DELETE FROM app.mcp_servers WHERE name = ANY($1)', [
    [
      LOGS_SERVER,
      BACKOFFICE_SERVER,
      SECOND_OAUTH_SERVER,
      UNREACHABLE_SERVER,
      WRONG_TOKEN_SERVER,
      NO_OAUTH_SERVER,
    ],
  ]);

/** Row 3: the tool the fixture adds to the back office before the list is read anew. */
const ADDED_TOOL = 'list_refunds';
/** A shared token the fixture refuses; a known value for the secrets scan. */
const WRONG_TOKEN = `e2e-wrong-shared-token-${randomUUID()}`;
/** An address where nobody answers. */
const NOBODY_URL = 'http://127.0.0.1:1/mcp';
/** Row 11: the task of Anna's scripted chat and its two calls. */
const RUN_TASK = 'INT-3 row 11: read the trace and the order';
const GET_TRACE = `mcp__${LOGS_SERVER}__get_trace`;
const GET_ORDER = `mcp__${BACKOFFICE_SERVER}__get_order`;
const TRACE_ARGS = { traceId: '0'.repeat(32) };
const ORDER_ARGS = { orderId: 'ord-00000001' };

/** Tools of the fixture sources as the registry shows them (by name; `readOnly` only for `readOnlyHint: true`). */
const LOGS_TOOL_NAMES = ['aggregate_logs', 'get_trace', 'search_logs'];

const LOGS_TOOLS = [
  ['aggregate_logs', true],
  ['get_trace', true],
  ['search_logs', true],
];

const BACKOFFICE_TOOLS = [
  ['create_incident_note', false],
  ['get_order', true],
  ['search_orders', true],
  ['search_sent_mail', true],
  ['send_mail', false],
];

/** One `app.audit_events` row of a registry server as the assertions read it. */
interface AuditRow {
  kind: string;
  actor: string;
  before: unknown;
  after: unknown;
  outcome: string;
  reason: string | null;
}

describe('enterprise-access / mcp-connect - API integration (real AppModule + real Postgres + MCP fixture process)', () => {
  let harness: TestApp;
  /** The test's own pool: users before the boot, cleanup after the app is closed. */
  let database: DatabaseConnection;
  let admin: Session;
  let admin2: Session;
  let anya: Session;
  let boris: Session;
  let gleb: Session;
  let adminRoleId: string | undefined;
  /** The sign-in settings as found, kept only when they had no public address and the test saved one. */
  let settingsWithoutPublicUrl: SignInSettings | undefined;
  /** Gives the built-in records back their models; run in `afterAll` while the app is up. */
  let restoreBuiltins: (() => Promise<void>) | undefined;
  /** Gives the platform back its default models (`useRunModels`); run in `afterAll` while the app is up. */
  let restoreModels: (() => Promise<void>) | undefined;
  const userIds: string[] = [];

  beforeAll(async () => {
    database = createDatabase({
      connectionString: databaseUrl(),
      poolMax: 2,
    });

    // An earlier suite of the run registered `logs` and `backoffice` and left them: this case registers them itself.
    await deleteRunServers(database.pool);
    const tag = randomUUID().slice(0, 8);
    const login = (name: string) => `e2e-mcp-${name}-${tag}`;

    const [anyaId, borisId, glebId] = [
      await insertUser(database.pool, {
        login: login('anya'),
        password: PASSWORD,
      }),
      await insertUser(database.pool, {
        login: login('boris'),
        password: PASSWORD,
      }),
      await insertUser(database.pool, {
        login: login('gleb'),
        password: PASSWORD,
      }),
    ];

    userIds.push(anyaId, borisId, glebId);

    harness = await createTestApp({
      workers: true,
      captureLog: true,
      mcpServers: [],
    });

    harness.model.completeText({ text: 'MCP conversation' });
    const { app } = harness;
    admin = await seedSuperAdmin(app, login('admin'));
    userIds.push(admin.id);
    anya = await signInWithPassword(app, login('anya'), PASSWORD);
    boris = await signInWithPassword(app, login('boris'), PASSWORD);
    gleb = await signInWithPassword(app, login('gleb'), PASSWORD);
    admin2 = await createUser(app, admin);
    userIds.push(admin2.id);

    // Anna's chat (row 11a) runs on the run's model; Gleb never gets a right: no MCP server is his.
    restoreModels = await useRunModels(app, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });

    restoreBuiltins = await pointBuiltinsAt(app, admin, DEFAULT_MODEL);

    await grantTo(
      app,
      admin,
      { userId: anya.id },
      { effect: 'allow', target: { kind: 'model', model: DEFAULT_MODEL } },
    );

    // The second administrator's right comes from a role (row 8 takes it away).
    const role = await expectBody(
      apiRequest(app, admin, 'post', '/admin/roles', { name: login('admins') }),
      201,
      RoleSummarySchema,
    );

    adminRoleId = role.id;

    await expectBody(
      apiRequest(app, admin, 'patch', `/admin/roles/${role.id}`, {
        isAdmin: true,
      }),
      200,
      RoleSummarySchema,
    );

    await expectBody(
      apiRequest(
        app,
        admin,
        'put',
        `/admin/users/${admin2.id}/roles/${role.id}`,
      ),
      200,
      z.unknown(),
    );

    // The user connect route reads only the saved public address. A saved one is used as it is - a killed
    // run must not leave the developer's database with this app's address; an unset one is set, and unset
    // again in afterAll.
    const settings = await expectBody(
      apiRequest(app, admin, 'get', '/admin/settings/sign-in'),
      200,
      SignInSettingsSchema,
    );

    if (settings.publicUrl === null) {
      settingsWithoutPublicUrl = settings;

      await expectBody(
        apiRequest(app, admin, 'put', '/admin/settings/sign-in', {
          ...settings,
          publicUrl: apiOrigin(app),
        }),
        200,
        SignInSettingsSchema,
      );
    }
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    try {
      try {
        await restoreBuiltins?.();
        await restoreModels?.();
      } finally {
        if (harness !== undefined && settingsWithoutPublicUrl !== undefined) {
          await expectBody(
            apiRequest(
              harness.app,
              admin,
              'put',
              '/admin/settings/sign-in',
              settingsWithoutPublicUrl,
            ),
            200,
            SignInSettingsSchema,
          );
        }
      }
    } finally {
      await harness?.close();
      // The servers take their accounts with them; the users take their sessions, role assignments and
      // personal grants; the model takes its grants.
      await deleteRunServers(database.pool);

      await removeRunRows(database.pool, {
        models: [DEFAULT_MODEL],
        roles: [],
      });

      if (adminRoleId !== undefined) {
        await database.pool.query(
          'DELETE FROM app.identity_roles WHERE id = $1',
          [adminRoleId],
        );
      }

      await database.pool.query(
        'DELETE FROM app.identity_users WHERE id = ANY($1)',
        [userIds],
      );

      await database.close();
    }
  }, TEST_TIMEOUT_MS);

  it(
    'a server is verified before it is saved, the OAuth return changes nothing without the session of the user who began it, a demoted administrator stores nothing, deletion removes every account, and no secret value appears in any response, audit row, log or history',
    async () => {
      const { app, fixture } = harness;
      const web = frontendOrigin();
      const pool = database.pool;
      /** Every API response of rows 1-10 except the authorization redirects (row 11 scans them). */
      const answers: string[] = [];
      /** Known secret values by label (row 11); a label never holds the value. */
      const secrets = new Map<string, string>();

      const keepSecret = (label: string, value: string | null | undefined) => {
        if (value === null || value === undefined || value === '') return;
        if (![...secrets.values()].includes(value)) {
          secrets.set(`${label} #${secrets.size}`, value);
        }
      };

      for (const [name, session] of Object.entries({
        admin,
        admin2,
        anya,
        boris,
        gleb,
      })) {
        keepSecret(`session cookie of ${name}`, session.cookie.split('=')[1]);
      }

      keepSecret('fixture shared token', FIXTURE_SHARED_TOKEN);
      keepSecret('wrong shared token', WRONG_TOKEN);

      const seen = (response: Response): Response => {
        answers.push(
          JSON.stringify({
            status: response.status,
            location: response.headers.location ?? null,
            body: response.text,
          }),
        );

        return response;
      };

      const call = async (
        session: Session,
        method: Method,
        path: string,
        body?: object,
      ): Promise<Response> =>
        seen(await apiRequest(app, session, method, path, body));

      const refusal = async (response: Promise<Response>, status: number) => {
        const answered = await response;
        expect(answered.status).toBe(status);
        const { errorCode, reason } = ApiErrorSchema.parse(answered.body);
        return { errorCode, reason };
      };

      const view = (response: Promise<Response>, status: number) =>
        expectBody(response, status, McpServerViewSchema);

      const toolsOf = (tools: readonly { name: string; readOnly: boolean }[]) =>
        tools.map((tool) => [tool.name, tool.readOnly]);

      const connections = (session: Session): Promise<McpConnection[]> =>
        expectBody(
          call(session, 'get', '/mcp/connections'),
          200,
          z.array(McpConnectionSchema),
        );

      /** The browser's return; the `code` and `state` it carries are kept for the scan. */
      const back = async (
        session: Session | null,
        params: OAuthReturn,
      ): Promise<Response> => {
        keepSecret('state', params.state);
        keepSecret('authorization code', params.code);
        return seen(await returnTo(app, session, params));
      };

      const ownersOn = async (server: string): Promise<string[]> => {
        const rows = await pool.query<{ owner_id: string }>(
          'SELECT owner_id FROM app.mcp_accounts WHERE server = $1 ORDER BY owner_id',
          [server],
        );

        return rows.rows.map((row) => row.owner_id);
      };

      /** Reads every stored token of the run's servers into the scan's values. */
      const keepStoredSecrets = async () => {
        const accounts = await pool.query<{
          owner_id: string;
          server: string;
          access_token: string | null;
          refresh_token: string | null;
        }>(
          'SELECT owner_id, server, access_token, refresh_token FROM app.mcp_accounts WHERE server = ANY($1)',
          [[BACKOFFICE_SERVER, SECOND_OAUTH_SERVER]],
        );

        for (const row of accounts.rows) {
          keepSecret(
            `access token ${row.owner_id}@${row.server}`,
            row.access_token,
          );

          keepSecret(
            `refresh token ${row.owner_id}@${row.server}`,
            row.refresh_token,
          );
        }

        const servers = await pool.query<{
          name: string;
          oauth_client_secret: string | null;
        }>(
          'SELECT name, oauth_client_secret FROM app.mcp_servers WHERE name = ANY($1)',
          [[BACKOFFICE_SERVER, SECOND_OAUTH_SERVER]],
        );

        for (const row of servers.rows) {
          keepSecret(`client secret ${row.name}`, row.oauth_client_secret);
        }
      };

      const auditOf = async (server: string): Promise<AuditRow[]> => {
        const rows = await pool.query<AuditRow>(
          `SELECT kind, actor, before, after, outcome, reason FROM app.audit_events
            WHERE object_type = 'mcp_server' AND object_id = $1 ORDER BY at, id`,
          [server],
        );

        return rows.rows;
      };

      /** A personal right of the user on every tool of a registered server. */
      const allowServer = (session: Session, server: string) =>
        grantTo(
          app,
          admin,
          { userId: session.id },
          { effect: 'allow', target: { kind: 'server', server } },
        );

      const runServerCount = async (): Promise<number> => {
        const rows = await pool.query<{ count: string }>(
          'SELECT count(*) FROM app.mcp_servers WHERE name LIKE $1',
          [`%${LOGS_SERVER.slice('logs'.length)}`],
        );

        return Number(rows.rows[0]?.count);
      };

      const exchangesOf = async (account: string) =>
        (await fixture.control.stats(account)).codeExchanges;

      const userConnect = (server: string) =>
        `/mcp/connections/${server}/connect`;

      /** A full user connection through the browser: begin, sign in at the fixture as `account`, return. */
      const connectAs = async (
        session: Session,
        account: string,
      ): Promise<string | undefined> => {
        const returned = await authorize(
          await beginConnect(app, session, userConnect(BACKOFFICE_SERVER)),
          {
            account,
          },
        );

        return (await back(session, returned)).headers.location;
      };

      // Row 1 - When: the administrator registers `logs` with the fixture's shared token
      const logsUrl = fixture.sharedUrl('logs');

      const registered = await view(
        call(admin, 'post', '/admin/mcp-servers', {
          name: LOGS_SERVER,
          url: logsUrl,
          mode: 'shared',
          sharedToken: FIXTURE_SHARED_TOKEN,
        }),
        201,
      );

      // Then: enabled with its tools marked, the token only as «set»; the read-back is the same
      expect({ ...registered, tools: toolsOf(registered.tools) }).toEqual({
        name: LOGS_SERVER,
        url: logsUrl,
        mode: 'shared',
        status: 'enabled',
        toolCount: 3,
        sharedTokenSet: true,
        oauthClientId: null,
        oauthClientSecretSet: false,
        note: '',
        tools: LOGS_TOOLS,
      });

      expect(
        await view(
          call(admin, 'get', `/admin/mcp-servers/${LOGS_SERVER}`),
          200,
        ),
      ).toEqual(registered);

      expect(await auditOf(LOGS_SERVER)).toEqual([
        {
          kind: 'admin_change',
          actor: admin.id,
          before: null,
          after: {
            name: LOGS_SERVER,
            url: logsUrl,
            mode: 'shared',
            enabled: true,
            tools: LOGS_TOOL_NAMES,
            note: '',
            sharedToken: 'secret_changed',
          },
          outcome: 'ok',
          reason: null,
        },
      ]);

      // Anna's right on the registered server (she reads it in row 11a)
      await allowServer(anya, LOGS_SERVER);

      // When: a wrong token replaces it; Then: 422 unauthorized, and the stored token still reads the list
      expect(
        await refusal(
          call(admin, 'patch', `/admin/mcp-servers/${LOGS_SERVER}`, {
            sharedToken: WRONG_TOKEN,
          }),
          422,
        ),
      ).toEqual({
        errorCode: 'MCP_SERVER_CHECK_FAILED',
        reason: 'unauthorized',
      });

      const reread = await expectBody(
        call(admin, 'post', `/admin/mcp-servers/${LOGS_SERVER}/tools/refresh`),
        200,
        RefreshMcpToolsResponseSchema,
      );

      expect([reread.server.status, reread.added, reread.removed]).toEqual([
        'enabled',
        [],
        [],
      ]);

      // When: the administrator replaces the token (the fixture knows one shared token, so with the same value)
      await view(
        call(admin, 'patch', `/admin/mcp-servers/${LOGS_SERVER}`, {
          sharedToken: FIXTURE_SHARED_TOKEN,
        }),
        200,
      );

      // Then: the audit of the replacement marks the token, never its value
      const replacement = (await auditOf(LOGS_SERVER)).at(-1);

      expect([replacement?.before, replacement?.after]).toEqual([
        {
          name: LOGS_SERVER,
          url: logsUrl,
          mode: 'shared',
          enabled: true,
          tools: LOGS_TOOL_NAMES,
          note: '',
        },
        {
          name: LOGS_SERVER,
          url: logsUrl,
          mode: 'shared',
          enabled: true,
          tools: LOGS_TOOL_NAMES,
          note: '',
          sharedToken: 'secret_changed',
        },
      ]);

      // Row 2 (UC-E1) - When: registrations that fail the check, and a taken name
      const serversBefore = await runServerCount();

      const rejected = [
        {
          name: UNREACHABLE_SERVER,
          url: NOBODY_URL,
          mode: 'shared',
          sharedToken: FIXTURE_SHARED_TOKEN,
        },
        {
          name: WRONG_TOKEN_SERVER,
          url: logsUrl,
          mode: 'shared',
          sharedToken: WRONG_TOKEN,
        },
        { name: NO_OAUTH_SERVER, url: logsUrl, mode: 'oauth' },
      ];

      const reasons = [];

      for (const body of rejected) {
        reasons.push(
          await refusal(call(admin, 'post', '/admin/mcp-servers', body), 422),
        );
      }

      // Then: each carries its reason
      expect(reasons).toEqual([
        { errorCode: 'MCP_SERVER_CHECK_FAILED', reason: 'unreachable' },
        { errorCode: 'MCP_SERVER_CHECK_FAILED', reason: 'unauthorized' },
        { errorCode: 'MCP_SERVER_CHECK_FAILED', reason: 'oauth_not_supported' },
      ]);

      // Then: a taken name at an address nobody answers is 409, not 422 - the name is refused before any check
      expect(
        await refusal(
          call(admin, 'post', '/admin/mcp-servers', {
            name: LOGS_SERVER,
            url: NOBODY_URL,
            mode: 'shared',
            sharedToken: FIXTURE_SHARED_TOKEN,
          }),
          409,
        ),
      ).toEqual({ errorCode: 'MCP_SERVER_NAME_TAKEN', reason: undefined });

      expect(await runServerCount()).toBe(serversBefore);

      // Row 3 - When: the administrator registers `backoffice` with personal OAuth
      const backofficeUrl = fixture.oauthUrl('backoffice');

      const waiting = await view(
        call(admin, 'post', '/admin/mcp-servers', {
          name: BACKOFFICE_SERVER,
          url: backofficeUrl,
          mode: 'oauth',
        }),
        201,
      );

      expect([
        waiting.status,
        waiting.toolCount,
        waiting.sharedTokenSet,
        waiting.tools,
      ]).toEqual(['awaiting_admin_account', 0, false, []]);

      // Anna's and Boris's rights on the registered server (Gleb has none)
      await allowServer(anya, BACKOFFICE_SERVER);
      await allowServer(boris, BACKOFFICE_SERVER);

      // Then: it cannot be switched on and no user sees it
      expect(
        await refusal(
          call(admin, 'patch', `/admin/mcp-servers/${BACKOFFICE_SERVER}`, {
            enabled: true,
          }),
          409,
        ),
      ).toEqual({ errorCode: 'MCP_SERVER_INCOMPLETE', reason: undefined });

      expect(await connections(anya)).toEqual([]);

      // When: the administrator connects his account through the browser
      const adminAuthorization = await beginConnect(
        app,
        admin,
        `/admin/mcp-servers/${BACKOFFICE_SERVER}/connect`,
      );

      expect(
        adminAuthorization.startsWith(`${fixture.baseUrl}/authorize?`),
      ).toBe(true);

      const adminReturn = await back(
        admin,
        await authorize(adminAuthorization, { account: 'admin' }),
      );

      // Then: back on the server's page, and the server is enabled with its list
      expect([adminReturn.status, adminReturn.headers.location]).toEqual([
        302,
        `${web}/admin/servers/${BACKOFFICE_SERVER}?connected=1`,
      ]);

      const completed = await view(
        call(admin, 'get', `/admin/mcp-servers/${BACKOFFICE_SERVER}`),
        200,
      );

      expect([completed.status, toolsOf(completed.tools)]).toEqual([
        'enabled',
        BACKOFFICE_TOOLS,
      ]);

      expect(await ownersOn(BACKOFFICE_SERVER)).toEqual([admin.id]);

      // When: a second administrator without an account reads the list anew; Then: 409, not the first one's account
      expect(
        await refusal(
          call(
            admin2,
            'post',
            `/admin/mcp-servers/${BACKOFFICE_SERVER}/tools/refresh`,
          ),
          409,
        ),
      ).toEqual({ errorCode: 'MCP_ACCOUNT_REQUIRED', reason: undefined });

      // When: the fixture lists one more tool and the first administrator reads the list anew
      await fixture.control.addTool({ source: 'backoffice', name: ADDED_TOOL });

      const refreshed = await expectBody(
        call(
          admin,
          'post',
          `/admin/mcp-servers/${BACKOFFICE_SERVER}/tools/refresh`,
        ),
        200,
        RefreshMcpToolsResponseSchema,
      );

      expect([
        refreshed.added,
        refreshed.removed,
        refreshed.server.toolCount,
      ]).toEqual([[ADDED_TOOL], [], 6]);

      // When: the administrator keeps the added tool as changing and marks the tools as reviewed
      await expectBody(
        call(
          admin,
          'patch',
          `/admin/mcp-servers/${BACKOFFICE_SERVER}/tools/${ADDED_TOOL}`,
          { readOnly: false },
        ),
        200,
        McpToolViewSchema,
      );

      const reviewed = await view(
        call(
          admin,
          'post',
          `/admin/mcp-servers/${BACKOFFICE_SERVER}/tools/reviewed`,
        ),
        200,
      );

      // Then: the tool is reviewed and stays changing, though the server marks it as reading
      expect(
        reviewed.tools.find((tool) => tool.name === ADDED_TOOL),
      ).toMatchObject({
        isNew: false,
        readOnly: false,
        overridden: true,
        serverReadOnly: true,
      });

      await keepStoredSecrets();

      // Row 4 - Then: Anna (permitted) sees the server needing her account; Gleb (no right) sees nothing
      expect(await connections(anya)).toEqual([
        {
          server: BACKOFFICE_SERVER,
          url: backofficeUrl,
          mode: 'oauth',
          status: 'needs_auth',
        },
      ]);

      expect(await connections(gleb)).toEqual([]);

      // Row 5 - When: starts that must be refused (disabled: the server is switched off for the row)
      const refusedStarts = [
        [gleb, BACKOFFICE_SERVER],
        [anya, UNKNOWN_SERVER],
        [anya, LOGS_SERVER],
      ] as const;

      const starts = [];

      for (const [session, server] of refusedStarts) {
        starts.push(await beginConnect(app, session, userConnect(server)));
      }

      await view(
        call(admin, 'patch', `/admin/mcp-servers/${BACKOFFICE_SERVER}`, {
          enabled: false,
        }),
        200,
      );

      starts.push(
        await beginConnect(app, anya, userConnect(BACKOFFICE_SERVER)),
      );

      await view(
        call(admin, 'patch', `/admin/mcp-servers/${BACKOFFICE_SERVER}`, {
          enabled: true,
        }),
        200,
      );

      // Then: each goes back to "My access" with the error, and the authorization server saw nobody
      expect(starts).toEqual([
        `${web}/account?error=connect_failed&server=${BACKOFFICE_SERVER}`,
        `${web}/account?error=connect_failed&server=${UNKNOWN_SERVER}`,
        `${web}/account?error=connect_failed&server=${LOGS_SERVER}`,
        `${web}/account?error=connect_failed&server=${BACKOFFICE_SERVER}`,
      ]);

      expect((await fixture.control.stats('anya')).authorizations).toBe(0);

      // Row 6 (UC-E2) - Given: Anna began a connection and the authorization server gave her a code
      const anyaFirst = await authorize(
        await beginConnect(app, anya, userConnect(BACKOFFICE_SERVER)),
        {
          account: 'anya',
        },
      );

      // When: Boris presents Anna's code and state with his own session
      const borisHijack = await back(boris, anyaFirst);

      // Then: refused without naming a server, nothing stored for either, no code exchanged
      expect([borisHijack.status, borisHijack.headers.location]).toEqual([
        302,
        `${web}/account?error=connect_failed`,
      ]);

      // When: Anna's own return of that request comes after; Then: the request is spent, it fails the same way
      const anyaLate = await back(anya, anyaFirst);

      expect(anyaLate.headers.location).toBe(
        `${web}/account?error=connect_failed`,
      );

      expect([
        await ownersOn(BACKOFFICE_SERVER),
        await exchangesOf('anya'),
      ]).toEqual([[admin.id], 0]);

      // When: Anna's own valid code and state of a new request come back at ANOTHER server's return address
      const anyaElsewhere = await authorize(
        await beginConnect(app, anya, userConnect(BACKOFFICE_SERVER)),
        {
          account: 'anya',
        },
      );

      const elsewhere = await back(anya, {
        ...anyaElsewhere,
        server: LOGS_SERVER,
      });

      // Then: refused; the request is consumed, so its return at its own address fails too; nothing stored, no code exchanged
      expect([elsewhere.status, elsewhere.headers.location]).toEqual([
        302,
        `${web}/account?error=connect_failed&server=${BACKOFFICE_SERVER}`,
      ]);

      expect((await back(anya, anyaElsewhere)).headers.location).toBe(
        `${web}/account?error=connect_failed`,
      );

      expect([
        await ownersOn(BACKOFFICE_SERVER),
        await exchangesOf('anya'),
      ]).toEqual([[admin.id], 0]);

      // When: Anna starts a new connection and its return comes without any cookie
      const anyaSecond = await authorize(
        await beginConnect(app, anya, userConnect(BACKOFFICE_SERVER)),
        {
          account: 'anya',
        },
      );

      const anonymous = await back(null, anyaSecond);

      // Then: 401, nothing consumed or stored
      expect([
        anonymous.status,
        ApiErrorSchema.parse(anonymous.body).errorCode,
      ]).toEqual([401, 'AUTH_REQUIRED']);

      expect([
        await ownersOn(BACKOFFICE_SERVER),
        await exchangesOf('anya'),
      ]).toEqual([[admin.id], 0]);

      // When: her return with her cookie; Then: connected
      const anyaConnected = await back(anya, anyaSecond);

      expect([anyaConnected.status, anyaConnected.headers.location]).toEqual([
        302,
        `${web}/account?connected=${BACKOFFICE_SERVER}`,
      ]);

      expect(await connections(anya)).toEqual([
        {
          server: BACKOFFICE_SERVER,
          url: backofficeUrl,
          mode: 'oauth',
          status: 'connected',
          expiresAt: null,
          tasks: [],
        },
      ]);

      expect(await ownersOn(BACKOFFICE_SERVER)).toEqual(
        [admin.id, anya.id].sort(),
      );

      // When: the same return is sent again; Then: refused, and no second exchange
      const replay = await back(anya, anyaSecond);

      expect(replay.headers.location).toBe(
        `${web}/account?error=connect_failed`,
      );

      expect(await exchangesOf('anya')).toBe(1);
      await keepStoredSecrets();

      // Row 7 - When: Boris's forged returns (each from a request of its own)
      const borisReturn = async (
        change: (returned: OAuthReturn) => OAuthReturn,
      ) => {
        const returned = await authorize(
          await beginConnect(app, boris, userConnect(BACKOFFICE_SERVER)),
          { account: 'boris' },
        );

        return (await back(boris, change(returned))).headers.location;
      };

      const forged = [
        await borisReturn((returned) => ({
          ...returned,
          iss: 'http://issuer.example.test',
        })),
        await borisReturn(({ iss: _iss, ...returned }) => returned),
      ];

      // Then: each is refused on "My access", no account and no code exchanged
      expect(forged).toEqual([
        `${web}/account?error=connect_failed&server=${BACKOFFICE_SERVER}`,
        `${web}/account?error=connect_failed&server=${BACKOFFICE_SERVER}`,
      ]);

      expect([
        await ownersOn(BACKOFFICE_SERVER),
        await exchangesOf('boris'),
      ]).toEqual([[admin.id, anya.id].sort(), 0]);

      // Row 8 (UC-E5) - Given: a second oauth server waits for its administrator's account
      await view(
        call(admin, 'post', '/admin/mcp-servers', {
          name: SECOND_OAUTH_SERVER,
          url: backofficeUrl,
          mode: 'oauth',
        }),
        201,
      );

      // When: the second administrator begins connecting, loses his right, then returns with a valid code
      const demotedAuthorization = await authorize(
        await beginConnect(
          app,
          admin2,
          `/admin/mcp-servers/${SECOND_OAUTH_SERVER}/connect`,
        ),
        { account: 'admin2' },
      );

      await expectBody(
        call(admin, 'delete', `/admin/users/${admin2.id}/roles/${adminRoleId}`),
        200,
        z.unknown(),
      );

      const demoted = await back(admin2, demotedAuthorization);

      // Then: refused on the server's page before any exchange; nothing stored; the refusal is audited
      expect([demoted.status, demoted.headers.location]).toEqual([
        302,
        `${web}/admin/servers/${SECOND_OAUTH_SERVER}?error=connect_failed`,
      ]);

      expect([
        await exchangesOf('admin2'),
        await ownersOn(SECOND_OAUTH_SERVER),
      ]).toEqual([0, []]);

      const stillWaiting = await view(
        call(admin, 'get', `/admin/mcp-servers/${SECOND_OAUTH_SERVER}`),
        200,
      );

      expect([stillWaiting.status, stillWaiting.tools]).toEqual([
        'awaiting_admin_account',
        [],
      ]);

      expect(
        (await auditOf(SECOND_OAUTH_SERVER)).filter(
          (row) => row.actor === admin2.id,
        ),
      ).toEqual([
        {
          kind: 'access_denied',
          actor: admin2.id,
          before: null,
          after: null,
          outcome: 'rejected',
          reason: 'admin_required',
        },
      ]);

      // Row 9 - When: Anna disconnects, twice; Then: 204 both times, her list needs her account again
      expect(
        (await call(anya, 'delete', `/mcp/connections/${BACKOFFICE_SERVER}`))
          .status,
      ).toBe(204);

      expect(await connections(anya)).toEqual([
        {
          server: BACKOFFICE_SERVER,
          url: backofficeUrl,
          mode: 'oauth',
          status: 'needs_auth',
        },
      ]);

      expect(
        (await call(anya, 'delete', `/mcp/connections/${BACKOFFICE_SERVER}`))
          .status,
      ).toBe(204);

      expect(await ownersOn(BACKOFFICE_SERVER)).toEqual([admin.id]);

      // Row 11a (UC-E3) - Given: Anna connected again, then the authorization server revoked her tokens
      expect(await connectAs(anya, 'anya')).toBe(
        `${web}/account?connected=${BACKOFFICE_SERVER}`,
      );

      await keepStoredSecrets();
      await fixture.control.revoke({ account: 'anya', which: 'all' });

      // When: one scripted run of her chat calls `logs` and `backoffice`
      const chat = harness.model.script({ task: RUN_TASK }, [
        {
          calls: [
            { tool: GET_TRACE, args: TRACE_ARGS },
            { tool: GET_ORDER, args: ORDER_ARGS },
          ],
        },
        { text: 'Read the trace; the order needs your account.' },
      ]);

      const anyaApi = chatApi(app, anya);
      const thread = await anyaApi.createThread();
      await anyaApi.send(thread.id, RUN_TASK);

      // The back-office call finds the account lost and asks Anna to connect; she answers «Not now»
      const openCard = (history: ConversationView) =>
        history.decisions.find(
          (decision) =>
            decision.kind === AGENTS_CONNECT_CONFIRMATION &&
            decision.status === 'open',
        );

      const card = openCard(
        await waitFor(
          () => anyaApi.history(thread.id),
          (history) => openCard(history) !== undefined,
          'the connection card of row 11',
        ),
      );

      if (card === undefined) throw new Error('no connection card');

      await anyaApi.decide(card.decisionId, { approve: false });

      const run = await waitFor(
        () => anyaApi.history(thread.id),
        (history) =>
          history.chat.status === 'idle' && history.entries.length === 5,
        'the scripted run of row 11',
      );

      // Then: the logs call succeeds, the back-office call ends without a sign-in and her connection stays in her list as ended
      expect(run.entries.map(entryLine)).toEqual([
        `task: ${RUN_TASK}`,
        `model_answer:  [${LOGS_SERVER}/get_trace, ${BACKOFFICE_SERVER}/get_order]`,
        'tool_result: get_trace success',
        'tool_result: get_order auth_required',
        'model_answer: Read the trace; the order needs your account. []',
      ]);

      expect(
        (await connections(anya)).map((row) => [row.server, row.status]),
      ).toEqual([[BACKOFFICE_SERVER, 'ended']]);

      // Row 10 - Given: Anna, Boris and the administrator have accounts on `backoffice`
      expect([
        await connectAs(anya, 'anya'),
        await connectAs(boris, 'boris'),
      ]).toEqual([
        `${web}/account?connected=${BACKOFFICE_SERVER}`,
        `${web}/account?connected=${BACKOFFICE_SERVER}`,
      ]);

      expect(await ownersOn(BACKOFFICE_SERVER)).toEqual(
        [admin.id, anya.id, boris.id].sort(),
      );

      await keepStoredSecrets();

      // When: the administrator deletes the server
      expect(
        (await call(admin, 'delete', `/admin/mcp-servers/${BACKOFFICE_SERVER}`))
          .status,
      ).toBe(204);

      // Then: no account names it; the history of its calls stays with the name as text
      expect(await ownersOn(BACKOFFICE_SERVER)).toEqual([]);

      const history = await pool.query<{
        server: string | null;
        tool: string;
        outcome: string | null;
      }>(
        `SELECT c.content ->> 'server' AS server, c.content ->> 'tool' AS tool, c.content ->> 'outcome' AS outcome
           FROM app.messages c
           JOIN app.conversations s ON s.id = c.conversation_id
          WHERE s.owner_id = $1 AND c.kind = 'tool_result' ORDER BY c.created_at, c.seq`,
        [anya.id],
      );

      expect(history.rows).toEqual([
        { server: LOGS_SERVER, tool: 'get_trace', outcome: 'success' },
        {
          server: BACKOFFICE_SERVER,
          tool: 'get_order',
          outcome: 'auth_required',
        },
      ]);

      // Row 11 - Then: no known value appears in the log, the audit, the responses, the history or the model's input
      const tokenLabels = [...secrets.keys()].filter((label) =>
        label.startsWith('access token'),
      );

      // The administrator's, Anna's three (rows 6, 11a, 10) and Boris's.
      expect(tokenLabels.length).toBe(5);

      const agentRows = await pool.query<{ content: unknown }>(
        `SELECT to_jsonb(m) AS content FROM app.messages m
           JOIN app.conversations s ON s.id = m.conversation_id WHERE s.owner_id = $1`,
        [anya.id],
      );

      const audit = await pool.query<{ row: unknown }>(
        `SELECT to_jsonb(a) AS row FROM app.audit_events a
          WHERE object_type = 'mcp_server' AND object_id = ANY($1)`,
        [[LOGS_SERVER, BACKOFFICE_SERVER, SECOND_OAUTH_SERVER]],
      );

      const places: Record<string, string> = {
        log: harness.log.join('\n'),
        audit: JSON.stringify(audit.rows),
        responses: answers.join('\n'),
        history: JSON.stringify([run, agentRows.rows]),
        'model input': JSON.stringify(chat.calls),
      };

      const leaks = Object.entries(places).flatMap(([place, text]) =>
        [...secrets]
          .filter(([, value]) => text.includes(value))
          .map(([label]) => `${label} in ${place}`),
      );

      expect(leaks).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});

/** A history entry as one literal line (the chat suite's form). */
function entryLine(entry: HistoryEntry): string {
  switch (entry.kind) {
    case 'model_answer': {
      const calls = entry.content.toolCalls.map((call) =>
        call.server === null ? call.tool : `${call.server}/${call.tool}`,
      );

      return `model_answer: ${entry.content.text} [${calls.join(', ')}]`;
    }
    case 'tool_result':
      return `tool_result: ${entry.content.tool} ${entry.content.outcome}`;
    case 'task':
    case 'user_message':
    case 'agent_message':
    case 'notice':
      return `${entry.kind}: ${entry.content.text}`;
    default:
      return entry.kind;
  }
}
