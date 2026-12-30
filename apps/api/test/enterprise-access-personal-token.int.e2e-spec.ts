// enterprise-access / personal-token - API integration (real AppModule + real Postgres + MCP fixture process)
// Design Doc: docs/features/enterprise-access/design-personal-token.md, Test Strategy UC-1 («Для ревью тестов: изоляция»),
//   UC-E1 («проверка права»), UC-E3 («никогда не в логах»); PRD: docs/features/enterprise-access/prd.md FR-41, FR-42, NFR-02
//   (AC-41.1, AC-41.2, AC-41.3, AC-41.6, AC-42.6).
// Test Type: Integration.
//
// Harness (follows apps/api/test/support/*): one `createTestApp({ workers: true, captureLog: true, mcpServers: [] })` - the fixture
//   process runs and its `/tracker/token/mcp` path accepts only personal tokens the test issues (`fixture.control.personalToken`); its
//   call log names the account of every call. The administrator registers the run's `tracker-personal` server in mode `token` with his
//   own token in `beforeAll`. Users come from `conversationsSetup` (the run's default model, a role allowed it); their right on the
//   server is a personal access level the administrator gives (`grantTo`). The main chat is scripted by marker (`chatReplies`).
// Mock boundary: the model. Real: SessionGuard, controllers, `McpRegistry`, `McpAccounts`, the access gate, the tool step, `AuditLog`, Postgres, the
//   fixture process over HTTP.
//
// NOT here on purpose: UC-2 (card with «Не сейчас», two waiting cards), UC-3 (OAuth card), UC-4 (server rejects a token: its account and
//   audit are asserted here only as a secrets channel), UC-5 (admin registration) and UC-E2 (`unattended`) - unit tables and the
//   existing mcp-connect specs carry them; the web card - its component test.

import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  CATALOGUE_HEADINGS,
  listUnder,
  type RecordedModelCall,
} from '@overture-os/agents/testing';
import {
  AGENTS_CONNECT_CONFIRMATION,
  ApiErrorSchema,
  CONNECT_SERVER_TOOL,
  McpConnectionSchema,
  McpServerViewSchema,
  type ConversationView,
  type McpConnection,
} from '@overture-os/contracts';
import { createDatabase, type DatabaseConnection } from '@overture-os/db';
import { databaseUrl, waitFor } from '@overture-os/db/testing';
import { readFixtureLog } from '@overture-os/mcp-fixture';

import { grantTo, removeRunRows, revokeFrom } from './support/access';
import { expectBody, type ChatApi } from './support/api';
import { chatReplies } from './support/chat-replies';
import { createTestApp, type TestApp } from './support/createTestApp';
import { conversationsSetup, type ConversationsSetup } from './support/library';
import { runName } from './support/mcp-servers';
import { toolResultsOf } from './support/record-tools';
import {
  apiRequest,
  seedSuperAdmin,
  type Method,
  type Session,
} from './support/session';

const TEST_TIMEOUT_MS = 180_000;
/** The run's server in mode `token` at the fixture's personal-token path of the tracker. */
const TRACKER = runName('tracker-personal');
const SEARCH = `mcp__${TRACKER}__search_tickets`;
const DONE = 'Done.';

/** One `mcp_token_changed` audit row as the assertions read it. */
interface TokenAudit {
  readonly actor: string;
  readonly before: unknown;
  readonly after: unknown;
  readonly outcome: string;
}
const MARK = { token: 'secret_changed' };

/** The names of the servers a model call lists as ones the user may be asked to connect. */
function serversToConnect(call: RecordedModelCall | undefined): string[] {
  if (call === undefined) throw new Error('the model was not called');
  return listUnder(call, CATALOGUE_HEADINGS.servers).map(
    (line) => line.split(' — ')[0] ?? '',
  );
}

describe('enterprise-access / personal-token - API integration (real AppModule + real Postgres + MCP fixture process)', () => {
  let harness: TestApp;
  let database: DatabaseConnection;
  let admin: Session;
  let setup: ConversationsSetup;
  let replies: ReturnType<typeof chatReplies>;
  const userIds: string[] = [];
  /** Known token values by label, from every case; UC-E3 scans the channels for them. */
  const secrets = new Map<string, string>();
  /** Every API answer of every case, as text (UC-E3 scans them). */
  const answers: string[] = [];

  const deleteRunRows = async (pool: DatabaseConnection['pool']) => {
    await pool.query('DELETE FROM app.audit_events WHERE object_id = $1', [
      TRACKER,
    ]);
    await pool.query('DELETE FROM app.mcp_servers WHERE name = $1', [TRACKER]);
  };

  /** A request as `session`; its answer is kept for the scan. */
  const call = async (
    session: Session,
    method: Method,
    path: string,
    body?: object,
  ): Promise<Response> => {
    const response = await apiRequest(harness.app, session, method, path, body);
    answers.push(
      JSON.stringify({ path, status: response.status, body: response.text }),
    );
    return response;
  };
  const connections = async (session: Session): Promise<McpConnection[]> =>
    expectBody(
      call(session, 'get', '/mcp/connections'),
      200,
      z.array(McpConnectionSchema),
    );
  const saveToken = (session: Session, token: string) =>
    call(session, 'put', `/mcp/connections/${TRACKER}/token`, { token });
  /** A new personal token of the fixture account; its earlier token stops working. */
  const issue = async (account: string): Promise<string> => {
    const token = await harness.fixture.control.personalToken(account);
    secrets.set(`token #${secrets.size} of ${account}`, token);
    return token;
  };
  const storedToken = async (ownerId: string): Promise<string | null> => {
    const { rows } = await database.pool.query<{ access_token: string | null }>(
      'SELECT access_token FROM app.mcp_accounts WHERE server = $1 AND owner_id = $2',
      [TRACKER, ownerId],
    );
    return rows[0]?.access_token ?? null;
  };
  const tokenAudit = async (
    actors: readonly string[],
  ): Promise<TokenAudit[]> => {
    const { rows } = await database.pool.query<TokenAudit>(
      `SELECT actor, before, after, outcome FROM app.audit_events
        WHERE kind = 'mcp_token_changed' AND object_id = $1 AND actor = ANY($2::text[]) ORDER BY at, id`,
      [TRACKER, actors],
    );
    return rows;
  };
  /** The accounts of the tracker calls the fixture received after `from` earlier ones. */
  const trackerAccounts = (from: number): string[] =>
    readFixtureLog(harness.fixtureLog.callLog)
      .filter((entry) => entry.source === 'tracker')
      .slice(from)
      .map((entry) => entry.account);
  const trackerCallCount = () => trackerAccounts(0).length;
  const allowTracker = (session: Session) =>
    grantTo(
      harness.app,
      admin,
      { userId: session.id },
      { effect: 'allow', target: { kind: 'server', server: TRACKER } },
    );
  const user = async (): Promise<ChatApi> => {
    const api = await setup.newUser();
    userIds.push(api.session.id);
    return api;
  };
  /** The conversation's view once `until` holds; the view is kept for the scan. */
  const viewWhen = async (
    api: ChatApi,
    threadId: string,
    until: (view: ConversationView) => boolean,
    label: string,
  ): Promise<ConversationView> => {
    const view = await waitFor(() => api.history(threadId), until, label);
    answers.push(JSON.stringify(view));
    return view;
  };
  const answered = (view: ConversationView) =>
    view.entries.some(
      (entry) => entry.kind === 'model_answer' && entry.content.text === DONE,
    );
  /** A new conversation of `api` whose message carries `marker`; returns its id. */
  const startChat = async (api: ChatApi, marker: string): Promise<string> => {
    const { id } = await api.createThread();
    await api.send(id, marker);
    return id;
  };
  /** One conversation whose chat calls the tracker once and answers; returns its view. */
  const searchOnce = async (api: ChatApi, marker: string) => {
    replies.on(marker, { text: DONE }, [
      { calls: [{ tool: SEARCH, args: { status: 'open' } }] },
    ]);
    const id = await startChat(api, marker);
    return viewWhen(api, id, answered, `the tracker call of ${marker}`);
  };
  const openConnectCard = (view: ConversationView) =>
    view.decisions.find(
      (decision) =>
        decision.kind === AGENTS_CONNECT_CONFIRMATION &&
        decision.status === 'open',
    );

  beforeAll(async () => {
    database = createDatabase({ connectionString: databaseUrl(), poolMax: 2 });
    await deleteRunRows(database.pool);
    harness = await createTestApp({
      workers: true,
      captureLog: true,
      mcpServers: [],
    });
    harness.model.completeText({ text: 'Personal token conversation' });
    replies = chatReplies(harness.model);
    admin = await seedSuperAdmin(
      harness.app,
      `e2e-pt-admin-${randomUUID().slice(0, 8)}`,
    );
    userIds.push(admin.id);
    setup = await conversationsSetup(harness.app, admin);
    // The administrator registers the server with his own token (KD-6): it becomes his account.
    const adminToken = await issue('admin');
    await expectBody(
      call(admin, 'post', '/admin/mcp-servers', {
        name: TRACKER,
        url: harness.fixture.tokenUrl('tracker'),
        mode: 'token',
        token: adminToken,
      }),
      201,
      McpServerViewSchema,
    );
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    try {
      await setup?.restore();
    } finally {
      await harness?.close();
      await deleteRunRows(database.pool);
      await removeRunRows(database.pool, {
        models: setup === undefined ? [] : [setup.model],
        roles: setup === undefined ? [] : [setup.roleId],
        users: userIds,
      });
      await database.close();
    }
  }, TEST_TIMEOUT_MS);

  // UC-1 (AC-41.1, AC-41.2, AC-41.3, AC-41.6, DC-5) and the main path - Для ревью тестов: изоляция.
  // Catches: a token stored or read by server alone, so one user's call goes with another's token; `PUT .../token` writing to an
  //   account other than the session's; a token echoed by the list or the save; a save or replacement left out of the audit, or
  //   audited with its value.
  it(
    'UC-1: each user saves his own token in My access, each call goes with its owner token, another user cannot write it, every save is audited without a value',
    async () => {
      const anna = await user();
      const boris = await user();
      await allowTracker(anna.session);
      await allowTracker(boris.session);
      const url = harness.fixture.tokenUrl('tracker');

      // Before saving: the server needs Anna's token
      expect(await connections(anna.session)).toEqual([
        { server: TRACKER, url, mode: 'token', status: 'needs_auth' },
      ]);

      // When: Anna and Boris save their tokens
      const annaToken = await issue('anna');
      const borisToken = await issue('boris');
      expect((await saveToken(anna.session, annaToken)).status).toBe(204);
      expect((await saveToken(boris.session, borisToken)).status).toBe(204);
      // Then: Anna's list says connected, with no value
      expect(await connections(anna.session)).toEqual([
        {
          server: TRACKER,
          url,
          mode: 'token',
          status: 'connected',
          expiresAt: null,
          schedules: [],
        },
      ]);

      // When: both agents call the tracker; Then: each call carries its owner's token
      const before = trackerCallCount();
      await searchOnce(anna, 'PT-UC1 anna first');
      await searchOnce(boris, 'PT-UC1 boris');
      expect(trackerAccounts(before)).toEqual(['anna', 'boris']);

      // When: Boris sends Anna's token with his own session
      expect((await saveToken(boris.session, annaToken)).status).toBe(204);
      // Then: it went to Boris's account only; Anna's account and her calls are unchanged
      expect([
        await storedToken(anna.session.id),
        await storedToken(boris.session.id),
      ]).toEqual([annaToken, annaToken]);
      const afterBoris = trackerCallCount();
      await searchOnce(anna, 'PT-UC1 anna second');
      expect(trackerAccounts(afterBoris)).toEqual(['anna']);

      // When: Anna replaces her token
      const annaNewToken = await issue('anna');
      expect((await saveToken(anna.session, annaNewToken)).status).toBe(204);
      expect(await storedToken(anna.session.id)).toBe(annaNewToken);

      // Then: one `mcp_token_changed` per save and replacement, each with the mark and no value
      expect(await tokenAudit([anna.session.id, boris.session.id])).toEqual([
        { actor: anna.session.id, before: null, after: MARK, outcome: 'saved' },
        {
          actor: boris.session.id,
          before: null,
          after: MARK,
          outcome: 'saved',
        },
        {
          actor: boris.session.id,
          before: MARK,
          after: MARK,
          outcome: 'saved',
        },
        { actor: anna.session.id, before: MARK, after: MARK, outcome: 'saved' },
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  // UC-E1 (AC-42.6, AC-41.3, DC-1, DC-3) - Для ревью тестов: проверка права.
  // Catches: a server the user has no right on listed as one to connect, or a card asked for it anyway; `PUT .../token` storing
  //   a token on a server not allowed to the user; a card answer with a token that stores it after the right was taken away.
  it(
    'UC-E1: without the right the server is not listed to connect, there is no card, no stored token, and a card answered after the right was taken stores nothing',
    async () => {
      const gleb = await user();
      const dina = await user();
      const connectCall = {
        calls: [{ tool: CONNECT_SERVER_TOOL, args: { server: TRACKER } }],
      };

      // When: Gleb (no right) has a turn, in which the model calls `connect_server` for the server anyway
      const glebTurn = replies.on('PT-E1 gleb', { text: DONE }, [connectCall]);
      const glebThread = await startChat(gleb, 'PT-E1 gleb');
      const glebView = await viewWhen(
        gleb,
        glebThread,
        answered,
        "Gleb's turn",
      );
      // Then: the server is not among those he may connect, the call is refused, no card
      expect(serversToConnect(glebTurn.calls[0])).not.toContain(TRACKER);
      expect(
        toolResultsOf(glebView, CONNECT_SERVER_TOOL).map((result) => [
          result.outcome,
          result.refusalReason,
        ]),
      ).toEqual([['refused', 'no_access']]);
      expect(glebView.decisions).toEqual([]);

      // When: Gleb saves a token; Then: 404 as for a missing server, nothing stored
      const glebResponse = await saveToken(gleb.session, await issue('gleb'));
      expect([
        glebResponse.status,
        ApiErrorSchema.parse(glebResponse.body).errorCode,
      ]).toEqual([404, 'MCP_SERVER_NOT_FOUND']);
      expect(await storedToken(gleb.session.id)).toBeNull();

      // Given: Dina has the right, her model asks to connect, and her card waits
      await allowTracker(dina.session);
      const dinaTurn = replies.on('PT-E1 dina', { text: DONE }, [connectCall]);
      const dinaThread = await startChat(dina, 'PT-E1 dina');
      const waiting = await viewWhen(
        dina,
        dinaThread,
        (view) => openConnectCard(view) !== undefined,
        "Dina's connection card",
      );
      expect(serversToConnect(dinaTurn.calls[0])).toContain(TRACKER);
      const card = openConnectCard(waiting);
      if (card === undefined) throw new Error('no connection card');

      // When: her right is taken away and she answers the card with a token
      await revokeFrom(
        harness.app,
        admin,
        { userId: dina.session.id },
        { kind: 'server', server: TRACKER },
      );
      const decided = await call(
        dina.session,
        'post',
        `/decisions/${card.decisionId}`,
        { approve: true, token: await issue('dina') },
      );
      // Then: 404, no account, the card still open
      expect([
        decided.status,
        ApiErrorSchema.parse(decided.body).errorCode,
      ]).toEqual([404, 'MCP_SERVER_NOT_FOUND']);
      expect(await storedToken(dina.session.id)).toBeNull();
      const after = await dina.history(dinaThread);
      answers.push(JSON.stringify(after));
      expect(
        after.decisions.find(
          (decision) => decision.decisionId === card.decisionId,
        )?.status,
      ).toBe('open');
    },
    TEST_TIMEOUT_MS,
  );

  // UC-E3 (NFR-02) - Для ревью тестов: никогда не в логах. Runs last: it scans what the cases above produced too.
  // Catches: a personal token in the process log (the decision body, the save body, the transport's error text, a failed schema check),
  //   in the audit, in an API answer (the list, the conversation view and its cards, the decision), in the agent's history (the call
  //   records, the question's result, the `child_finished` message) or in a request to the model.
  it(
    'UC-E3: no personal token appears in the log, the audit, the API answers, the agent history or the model requests',
    async () => {
      const vera = await user();
      await allowTracker(vera.session);

      // When: Vera connects from the card in her conversation, and her chat then calls the tracker
      replies.on('PT-E3 card', { text: DONE }, [
        { calls: [{ tool: CONNECT_SERVER_TOOL, args: { server: TRACKER } }] },
        { calls: [{ tool: SEARCH, args: { status: 'open' } }] },
      ]);
      const cardThread = await startChat(vera, 'PT-E3 card');
      const waiting = await viewWhen(
        vera,
        cardThread,
        (view) => openConnectCard(view) !== undefined,
        "Vera's connection card",
      );
      const card = openConnectCard(waiting);
      if (card === undefined) throw new Error('no connection card');
      const decided = await call(
        vera.session,
        'post',
        `/decisions/${card.decisionId}`,
        { approve: true, token: await issue('vera') },
      );
      expect(decided.status).toBe(200);
      const connected = await viewWhen(
        vera,
        cardThread,
        answered,
        "Vera's call after the card",
      );
      expect(
        toolResultsOf(connected, 'search_tickets').map(
          (result) => result.outcome,
        ),
      ).toEqual(['success']);

      // When: the server rejects her token on the next call, and she answers its connection card «Not now»
      await harness.fixture.control.revokePersonalToken('vera');
      replies.on('PT-E3 rejected', { text: DONE }, [
        { calls: [{ tool: SEARCH, args: { status: 'open' } }] },
      ]);
      const rejectedThread = await startChat(vera, 'PT-E3 rejected');
      const asked = await viewWhen(
        vera,
        rejectedThread,
        (view) => openConnectCard(view) !== undefined,
        'the connection card of the rejected call',
      );
      const callCard = openConnectCard(asked);
      if (callCard === undefined) throw new Error('no connection card');
      expect(
        (
          await call(
            vera.session,
            'post',
            `/decisions/${callCard.decisionId}`,
            { approve: false },
          )
        ).status,
      ).toBe(200);
      const rejected = await viewWhen(
        vera,
        rejectedThread,
        answered,
        'the end of the rejected call',
      );
      expect(
        toolResultsOf(rejected, 'search_tickets').map((result) => [
          result.outcome,
          result.text,
        ]),
      ).toEqual([
        [
          'auth_required',
          expect.stringContaining('The user refused to sign in.'),
        ],
      ]);
      expect(await storedToken(vera.session.id)).toBeNull();

      // When: she saves a new token from the list, and a save fails its schema check
      expect((await saveToken(vera.session, await issue('vera'))).status).toBe(
        204,
      );
      const oversized = `oversized-token-${randomUUID()}`;
      secrets.set('oversized token', oversized);
      expect(
        (await saveToken(vera.session, oversized.padEnd(4097, 'x'))).status,
      ).toBe(400);

      // Then: no known value anywhere
      const owners = userIds;
      const pool = database.pool;
      const audit = await pool.query<{ row: unknown }>(
        `SELECT to_jsonb(a) AS row FROM app.audit_events a
          WHERE object_id = $1 OR actor = ANY($2::text[])`,
        [TRACKER, owners],
      );
      const history = await pool.query<{ row: unknown }>(
        `SELECT to_jsonb(m) AS row FROM app.messages m
           JOIN app.conversations c ON c.id = m.conversation_id WHERE c.owner_id = ANY($1::uuid[])
         UNION ALL
         SELECT to_jsonb(r) FROM app.tool_results r
           JOIN app.conversations c ON c.id = r.conversation_id WHERE c.owner_id = ANY($1::uuid[])
         UNION ALL
         SELECT to_jsonb(t) FROM app.runtime_tasks t WHERE t.owner_id = ANY($1::uuid[])
         UNION ALL
         SELECT to_jsonb(i) FROM app.runtime_inbox i
           JOIN app.runtime_tasks t ON t.task_id = i.recipient_id WHERE t.owner_id = ANY($1::uuid[])`,
        [owners],
      );
      const places: Record<string, string> = {
        log: harness.log.join('\n'),
        audit: JSON.stringify(audit.rows),
        answers: answers.join('\n'),
        history: JSON.stringify(history.rows),
        'model requests': JSON.stringify(harness.model.calls),
      };
      const leaks = Object.entries(places).flatMap(([place, text]) =>
        [...secrets]
          .filter(([, value]) => text.includes(value))
          .map(([label]) => `${label} in ${place}`),
      );
      expect(leaks).toEqual([]);
      // Then: the audit of Vera's card save, the server's rejection and her list save carries only the mark
      expect(
        (await tokenAudit([vera.session.id, 'system'])).map((row) => [
          row.actor,
          row.before,
          row.after,
        ]),
      ).toEqual([
        [vera.session.id, null, MARK],
        ['system', MARK, null],
        [vera.session.id, null, MARK],
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});
