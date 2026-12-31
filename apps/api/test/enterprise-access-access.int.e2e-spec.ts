import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  availableTools,
  createLatch,
  typedText,
  type RecordedModelCall,
  type ScriptedToolCall,
  type TextScript,
} from '@overture-os/agents/testing';
import {
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  CreateCatalogModelBodySchema,
  GrantSchema,
  MyModelsSchema,
  StartRefusedErrorSchema,
  type ConversationView,
  type CreateGrantBody,
  type CreateRecordBody,
  type Grant,
  type HistoryEntry,
  type MyModel,
} from '@overture-os/contracts';
import { createDatabase, type DatabaseConnection } from '@overture-os/db';
import { databaseUrl, waitFor } from '@overture-os/db/testing';
import { readFixtureLog } from '@overture-os/mcp-fixture';

import {
  addModel,
  allowRole,
  auditOf,
  grantTo,
  removeRunRows,
  revokeFrom,
  runModel,
  spendOf,
  useRunModels,
  type McpTestTarget,
  type ModelPrices,
  type RunRole,
} from './support/access';
import {
  chatApi,
  expectBody,
  expectError,
  hasAnswer,
  untilIdle,
  type ChatApi,
} from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  agentBody,
  BUILTIN,
  createRecord,
  listedNameOf,
  pointBuiltinsAt,
  recordName,
  setRoleRights,
  shareThroughPlugin,
} from './support/library';
import { BACKOFFICE_SERVER, LOGS_SERVER } from './support/mcp-servers';
import { agentNamed, toolOutcomesOf, treeOf } from './support/record-tools';
import {
  apiRequest,
  insertUser,
  seedSuperAdmin,
  signInWithPassword,
  type Method,
  type Session,
} from './support/session';

/** Bound of one case; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 180_000;

const PASSWORD = 'e2e-password-12';

/** The model of the file's built-in records (`pointBuiltinsAt`): every chat runs on it. 1 USD input and 5 USD output per million tokens. */
const MODEL_A = runModel('a');

const PRICES_1_5: ModelPrices = {
  prices: {
    inputUsdPerMTok: 1,
    outputUsdPerMTok: 5,
    cacheWriteUsdPerMTok: 0,
    cacheReadUsdPerMTok: 0,
  },
};

const PRICES_2_10: ModelPrices = {
  prices: {
    inputUsdPerMTok: 2,
    outputUsdPerMTok: 10,
    cacheWriteUsdPerMTok: 0,
    cacheReadUsdPerMTok: 0,
  },
};

const PRICES_3_15: ModelPrices = {
  prices: {
    inputUsdPerMTok: 3,
    outputUsdPerMTok: 15,
    cacheWriteUsdPerMTok: 0,
    cacheReadUsdPerMTok: 0,
  },
};

/**
 * Usage of a helper call (titles, starting a background agent) that costs next to nothing: one token each way. A zero
 * would be a missing count, which the model client fills with an estimate.
 */
const HELPER_USAGE = { inputTokens: 1, outputTokens: 1 } as const;
/** The most a helper call costs at 1 / 5 USD per million: a call above it is a paid one. */
const HELPER_CALL_USD = 0.00001;
/** 1000 input and 100 output tokens: 0,0015 USD at 1 / 5, 0,003 USD at 2 / 10. */
const SMALL_CALL = { inputTokens: 1000, outputTokens: 100 } as const;
const HELD_CALL = { inputTokens: 10_000, outputTokens: 1000 } as const;
/** The title every conversation gets (the text script of `beforeAll`); a model call of the user at the helper usage. */
const TITLE = 'Access title';

/** The run's servers (registered by `createTestApp` at the fixture's shared-token paths). */
const mcpTool = (server: string, tool: string) => `mcp__${server}__${tool}`;
const CREATE_NOTE = mcpTool(BACKOFFICE_SERVER, 'create_incident_note');
const GET_ORDER = mcpTool(BACKOFFICE_SERVER, 'get_order');
const SEARCH_ORDERS = mcpTool(BACKOFFICE_SERVER, 'search_orders');
const SEARCH_SENT_MAIL = mcpTool(BACKOFFICE_SERVER, 'search_sent_mail');
const SEND_MAIL = mcpTool(BACKOFFICE_SERVER, 'send_mail');
const AGGREGATE_LOGS = mcpTool(LOGS_SERVER, 'aggregate_logs');
const GET_TRACE = mcpTool(LOGS_SERVER, 'get_trace');
const SEARCH_LOGS = mcpTool(LOGS_SERVER, 'search_logs');
const RUN_CODE = 'run_code';

const ACCESS_SUBAGENT = 'access-subagent';

function accessCheckDeepAgent(): Extract<
  CreateRecordBody,
  { kind: 'deep_agent' }
> {
  return {
    kind: 'deep_agent',
    name: recordName('access-check'),
    description:
      'Test deep agent of the access integration tests: one subagent that writes an incident note.',
    content: {
      prompt: `Give the work to the subagent ${ACCESS_SUBAGENT} with task.`,
      servers: [],
      model: MODEL_A,
      maxTurns: 6,
      subagents: [
        {
          name: ACCESS_SUBAGENT,
          description: 'Writes the incident note of the access check.',
          prompt:
            'You write the incident note of the access check from your assignment.',
          servers: [BACKOFFICE_SERVER],
          model: MODEL_A,
          maxTurns: 4,
          maxRuns: 1,
        },
      ],
      finalSubagent: ACCESS_SUBAGENT,
      listDelegation: false,
      selfLearning: false,
      scripts: [],
      procedures: [],
      skills: [],
    },
  };
}

/** The log record of a quota refusal (`ModelClient`: `access gate refused a model call`). */
const QuotaRefusalRecordSchema = z.object({
  message: z.literal('access gate refused a model call'),
  fields: z.object({
    ownerId: z.string(),
    reason: z.literal('quota_exhausted'),
    spentUsd: z.number(),
    quotaUsd: z.number(),
    month: z.string(),
  }),
});

/** A `start_agent` call of a scripted answer: the agent record named `agent` runs on its own model; by default the general agent on `A`. */
function startAgent(
  description: string,
  prompt: string,
  agent: string = BUILTIN.generalPurpose.name,
): ScriptedToolCall {
  return { tool: 'start_agent', args: { agent, description, prompt } };
}

/** A read `run_code` call whose script calls `name` and returns `<outcome> <reason>` of the refusal, or `passed`. */
function refusedFromCode(
  description: string,
  name: string,
  args: object,
): ScriptedToolCall {
  const script = [
    `try { await callTool(${JSON.stringify(name)}, ${JSON.stringify(args)}); return "passed"; }`,
    'catch (error) { return error.outcome + " " + error.reason; }',
  ].join('\n');

  return { tool: RUN_CODE, args: { description, class: 'read', script } };
}

/** The tools a model call can reach that rights decide: `run_code` and the MCP tools (offered or listed as tools to load), sorted. */
function offered(call: RecordedModelCall | undefined): string[] {
  return availableTools(call)
    .filter((name) => name === RUN_CODE || name.startsWith('mcp__'))
    .sort();
}

/** The reports of child agents in the history. */
function reportsOf(
  view: ConversationView,
): Extract<HistoryEntry, { kind: 'child_report' }>['content'][] {
  return view.entries.flatMap((entry) =>
    entry.kind === 'child_report' ? [entry.content] : [],
  );
}

/** A new conversation of the user with its first message sent. */
async function startConversation(api: ChatApi, text: string): Promise<string> {
  const { id } = await api.createThread();
  await api.send(id, text);
  return id;
}

describe('enterprise-access / access - API integration (real AppModule + real Postgres + MCP fixture process)', () => {
  // One boot per file: two apps with workers over one database would step each other's tasks.
  let harness: TestApp;
  /** The test's own pool: the cleanup after the app is closed. */
  let database: DatabaseConnection;
  let admin: Session;
  /** The text script of every title: zero tokens, so a title costs nothing. */
  let titles: TextScript;

  /** Every row the file makes, removed in `afterAll`. */
  const made = {
    users: [] as string[],
    roles: [] as string[],
    models: [MODEL_A] as string[],
  };

  /**
   * The user who leads the plugins that give a case's user an agent on a given model (`agentOn`), and the
   * models he is allowed personally so far; made by the first `agentOn`.
   */
  let pluginLead:
    { readonly session: Session; readonly models: Set<string> } | undefined;

  /** Gives the built-in records back their models; run in `afterAll` before the run's rows go. */
  let restoreBuiltins: (() => Promise<void>) | undefined;
  /** Gives the platform back its default models (`useRunModels`); run in `afterAll` before the run's rows go. */
  let restoreModels: (() => Promise<void>) | undefined;

  const adminRequest = (method: Method, path: string, body?: object) =>
    apiRequest(harness.app, admin, method, path, body);

  /** A user written before sign-in (`insertUser`) and signed in with a password. */
  async function user(name: string): Promise<Session> {
    const login = `e2e-access-${name}-${randomUUID().slice(0, 8)}`;

    made.users.push(
      await insertUser(harness.pool, { login, password: PASSWORD }),
    );

    return signInWithPassword(harness.app, login, PASSWORD);
  }

  /** A role of the run allowed `models` and `servers` without a quota. */
  async function runRole(
    name: string,
    models: readonly string[] = [],
    servers: readonly string[] = [],
  ): Promise<RunRole> {
    const role = await allowRole(harness.app, admin, { name, models, servers });
    made.roles.push(role.id);
    return role;
  }

  /** A catalogue model of the run, added through `POST /api/admin/models`. */
  async function catalogueModel(
    base: string,
    prices: ModelPrices,
  ): Promise<string> {
    const id = runModel(base);
    made.models.push(id);
    await addModel(harness.app, admin, { id, ...prices });
    return id;
  }

  const grant = (
    holder: { roleId: string } | { userId: string },
    effect: 'allow' | 'deny',
    target: CreateGrantBody['target'],
    quotaUsd?: number,
  ) =>
    grantTo(harness.app, admin, holder, {
      effect,
      target,
      ...(quotaUsd === undefined ? {} : { quotaUsd }),
    });

  /** A server or tool right of `holder`, kept as an access level. */
  const level = (
    holder: { roleId: string } | { userId: string },
    effect: 'allow' | 'deny',
    target: McpTestTarget,
  ) => grantTo(harness.app, admin, holder, { effect, target });

  async function removeGrant(id: string): Promise<void> {
    await expectBody(
      adminRequest('delete', `/admin/grants/${id}`),
      204,
      z.unknown(),
    );
  }

  async function grantsOfRole(roleId: string): Promise<Grant[]> {
    return expectBody(
      adminRequest('get', `/admin/grants?roleId=${roleId}`),
      200,
      z.array(GrantSchema),
    );
  }

  /**
   * An agent record on `model` that only `viewer` (besides its lead) sees: the plugin lead, allowed `model`, saves a
   * personal agent on it, copies it into a plugin of his own, releases it and gives it to `viewer`, who turns it on.
   * Returns the name the chat starts it by, `<plugin>:<name>`; the start runs on the record's model
   * and the viewer's rights. Like the general agent it stands in for, it may list its agents.
   */
  async function agentOn(model: string, viewer: Session): Promise<string> {
    if (pluginLead === undefined) {
      const session = await user('plugin-lead');
      const leads = await runRole('plugin-lead');

      await setRoleRights(harness.app, admin, leads.id, {
        managePlugins: true,
      });

      await leads.add(session);
      pluginLead = { session, models: new Set() };
    }

    const lead = pluginLead;
    if (!lead.models.has(model)) {
      await grant({ userId: lead.session.id }, 'allow', {
        kind: 'model',
        model,
      });

      lead.models.add(model);
    }

    const personal = await createRecord(
      harness.app,
      lead.session,
      agentBody(recordName(`agent on ${model}`), {
        model,
        tools: ['list_agents'],
      }),
    );

    const {
      records: [record],
    } = await shareThroughPlugin(harness.app, lead.session, [personal.id], {
      userIds: [viewer.id],
      enabledBy: [viewer],
    });

    if (record === undefined) throw new Error('no plugin record');

    return listedNameOf(record);
  }

  /** `GET /api/access/models` of the user. */
  async function myModels(session: Session): Promise<MyModel[]> {
    const page = await expectBody(
      apiRequest(harness.app, session, 'get', '/access/models'),
      200,
      MyModelsSchema,
    );

    return page.models;
  }

  /** `access_denied` records of `objectType` by the named users as `<name> <object> <outcome> <reason>`, sorted. */
  async function deniedAudit(
    objectType: 'tool' | 'model',
    users: Readonly<Record<string, Session>>,
  ): Promise<string[]> {
    const names = new Map(
      Object.entries(users).map(([name, session]) => [session.id, name]),
    );

    const rows = await auditOf(harness.pool, {
      kind: 'access_denied',
      objectType,
      actors: [...names.keys()],
    });

    return rows
      .map(
        (row) =>
          `${names.get(row.actor)} ${row.objectId} ${row.outcome} ${row.reason}`,
      )
      .sort();
  }

  /** What reached the fixture servers, as `<source> <account> <tool>` in arrival order. */
  function journal(): string[] {
    return readFixtureLog(harness.fixtureLog.callLog).map(
      (entry) => `${entry.source} ${entry.account} ${entry.tool}`,
    );
  }

  /** Spend, quota and month of each `quota_exhausted` verdict the gate logged for the user, in order. */
  function quotaRefusals(
    ownerId: string,
  ): { spentUsd: number; quotaUsd: number; month: string }[] {
    return harness.log.flatMap((line) => {
      let record: unknown;

      try {
        record = JSON.parse(line);
      } catch {
        return [];
      }

      const parsed = QuotaRefusalRecordSchema.safeParse(record);
      if (!parsed.success || parsed.data.fields.ownerId !== ownerId) return [];

      const { spentUsd, quotaUsd, month } = parsed.data.fields;
      return [{ spentUsd, quotaUsd, month }];
    });
  }

  /** Waits until the conversation's title is written: the title's model call is over. */
  async function untilTitled(api: ChatApi, threadId: string): Promise<void> {
    await waitFor(
      () => api.getThread(threadId),
      (thread) => thread.title === TITLE,
      `the title of ${threadId}`,
    );
  }

  beforeAll(async () => {
    database = createDatabase({ connectionString: databaseUrl(), poolMax: 2 });

    harness = await createTestApp({
      workers: true,
      captureLog: true,
      mcpServers: ['logs', 'backoffice'],
    });

    titles = harness.model.completeText({ text: TITLE, usage: HELPER_USAGE });

    admin = await seedSuperAdmin(
      harness.app,
      `e2e-access-admin-${randomUUID().slice(0, 8)}`,
    );

    made.users.push(admin.id);

    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: MODEL_A, ...PRICES_1_5 },
    });

    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, MODEL_A);
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    try {
      try {
        await restoreBuiltins?.();
        await restoreModels?.();
      } finally {
        await harness?.close();
      }
    } finally {
      // The servers take their accounts; the users their sessions, memberships, personal grants, conversations,
      // agents, own records and plugins (the lead's), ledger rows and audit records; the roles and models their grants.
      await database.pool.query(
        'DELETE FROM app.mcp_servers WHERE name = ANY($1)',
        [[LOGS_SERVER, BACKOFFICE_SERVER]],
      );

      await removeRunRows(database.pool, made);
      await database.close();
    }
  }, TEST_TIMEOUT_MS);

  it(
    'tools are offered, run, confirmed and run from code or a workflow only by the rights of the turn, a deny wins at every door, a refusal reaches no server, and a refusal from code leaves exactly one audit record',
    async () => {
      // Given: two users on the run's model; the roles that will hold the server rights have none yet
      const anya = await user('int1-anya');
      const gleb = await user('int1-gleb');
      const people = { anya, gleb };
      const models = await runRole('int1-models', [MODEL_A]);
      for (const session of [anya, gleb]) await models.add(session);
      const sre = await runRole('int1-sre');
      const logsReaders = await runRole('int1-logs');

      /**
       * Refused tool calls of the case's users, direct and from code, as `<name> <door> <target> <reason>`: a
       * direct call to a tool the set did not offer keeps the name the model asked for; an offered one (refused after
       * its confirmation) and a call from code keep their server and tool.
       */
      const refusedCalls = async (): Promise<string[]> => {
        const names = new Map(
          Object.entries(people).map(([name, session]) => [session.id, name]),
        );

        const { rows } = await harness.pool.query<{
          owner: string;
          door: string;
          target: string;
          reason: string;
        }>(
          `SELECT s.owner_id AS owner, 'call' AS door,
                  coalesce(c.content ->> 'server' || '/' || (c.content ->> 'tool'), c.content ->> 'tool') AS target,
                  c.content ->> 'refusalReason' AS reason
             FROM app.messages c JOIN app.conversations s ON s.id = c.conversation_id
            WHERE s.owner_id = ANY($1::uuid[]) AND c.kind = 'tool_result' AND c.content ->> 'outcome' = 'refused'
           UNION ALL
           SELECT s.owner_id, 'code', k.server || '/' || k.tool, k.refusal_reason
             FROM app.code_calls k JOIN app.conversations s ON s.id = k.conversation_id
            WHERE s.owner_id = ANY($1::uuid[]) AND k.outcome = 'refused'`,
          [[...names.keys()]],
        );

        return rows
          .map(
            (row) =>
              `${names.get(row.owner)} ${row.door} ${row.target} ${row.reason}`,
          )
          .sort();
      };

      const toolAudit = () => deniedAudit('tool', people);

      const postGrant = (body: object) =>
        adminRequest('post', '/admin/grants', body);

      const twice = {
        userId: anya.id,
        effect: 'allow',
        target: { kind: 'model', model: MODEL_A },
      };

      const once = await expectBody(postGrant(twice), 201, GrantSchema);

      expect((await expectError(postGrant(twice), 409)).errorCode).toBe(
        'GRANT_EXISTS',
      );

      await removeGrant(once.id);

      // 2. Setup: `sre` holds `backoffice`, Anya is in it with a personal deny of `create_incident_note`;
      //    Gleb has `logs` by a role and a personal right on `backoffice/create_incident_note`
      await level({ roleId: sre.id }, 'allow', {
        kind: 'server',
        server: BACKOFFICE_SERVER,
      });

      await sre.add(anya);

      await level({ userId: anya.id }, 'deny', {
        kind: 'tool',
        server: BACKOFFICE_SERVER,
        tool: 'create_incident_note',
      });

      const logsRight = { kind: 'server', server: LOGS_SERVER } as const;
      await level({ roleId: logsReaders.id }, 'allow', logsRight);
      await logsReaders.add(gleb);

      const glebNoteRight = {
        kind: 'tool',
        server: BACKOFFICE_SERVER,
        tool: 'create_incident_note',
      } as const;

      await level({ userId: gleb.id }, 'allow', glebNoteRight);

      // Anya's own deep agent record: her chat may start it, and its subagent names `backoffice`
      const accessCheck = await createRecord(
        harness.app,
        anya,
        accessCheckDeepAgent(),
      );

      const anyaTask =
        'INT-1: Anya writes the incident note and starts the access check';

      const glebTask = 'INT-1: Gleb writes the incident note';
      const question = 'INT-1: write the incident note of the order';

      const subagentTask =
        'INT-1: the deep agent subagent writes the incident note';

      const anyaChat = harness.model.script(
        { task: anyaTask },
        [
          {
            calls: [
              {
                tool: CREATE_NOTE,
                args: { orderId: 'ord-0000a001', text: 'INT-1: from the chat' },
              },
            ],
          },
          {
            calls: [
              {
                tool: 'start_deep_agent',
                args: {
                  deepAgent: accessCheck.name,
                  question,
                  boundaries: '',
                  result: '',
                },
              },
            ],
          },
          { text: 'the access check is running' },
        ],
        { thereafter: { text: 'the report is noted' } },
      );

      harness.model.script(
        { task: JSON.stringify({ question, boundaries: '', result: '' }) },
        [
          {
            calls: [
              {
                tool: 'task',
                args: {
                  subagentType: ACCESS_SUBAGENT,
                  description: subagentTask,
                },
              },
            ],
          },
        ],
        { thereafter: { text: 'the subagent reported' } },
      );

      // The subagent's one `task` entry: the question of the brief as its labelled line, then the assignment.
      const subagent = harness.model.script(
        { task: `Question: ${question}\n\n${subagentTask}` },
        [
          {
            calls: [
              {
                tool: CREATE_NOTE,
                args: {
                  orderId: 'ord-0000a002',
                  text: 'INT-1: from the deep agent',
                },
              },
              refusedFromCode('A note from the script', CREATE_NOTE, {
                orderId: 'ord-0000a003',
                text: 'INT-1: from code',
              }),
            ],
          },
          { text: 'the note was refused' },
        ],
      );

      const glebChat = harness.model.script({ task: glebTask }, [
        {
          calls: [
            {
              tool: CREATE_NOTE,
              args: {
                orderId: 'ord-0000c001',
                text: 'INT-1: Gleb, after approval',
              },
            },
          ],
        },
        { text: 'the note waited for the decision' },
      ]);

      const anyaApi = chatApi(harness.app, anya);
      const glebApi = chatApi(harness.app, gleb);
      const anyaThread = await startConversation(anyaApi, anyaTask);
      const glebThread = await startConversation(glebApi, glebTask);

      await Promise.all([anyaChat.called(1), glebChat.called(1)]);

      expect(offered(anyaChat.calls[0])).toEqual([
        GET_ORDER,
        SEARCH_ORDERS,
        SEARCH_SENT_MAIL,
        SEND_MAIL,
        RUN_CODE,
      ]);

      expect(offered(glebChat.calls[0])).toEqual([
        CREATE_NOTE,
        AGGREGATE_LOGS,
        GET_TRACE,
        SEARCH_LOGS,
        RUN_CODE,
      ]);

      const brief = await waitFor(
        () => anyaApi.history(anyaThread),
        (view) =>
          view.decisions.some(
            (d) => d.kind === AGENTS_BRIEF_CONFIRMATION && d.status === 'open',
          ),
        "the brief of Anya's deep agent",
      );

      const briefId =
        brief.decisions.find((d) => d.kind === AGENTS_BRIEF_CONFIRMATION)
          ?.decisionId ?? '';

      expect(await anyaApi.decide(briefId, { approve: true })).toEqual({
        outcome: 'resolved',
      });

      await Promise.all([subagent.called(2), anyaChat.called(3)]);

      expect(
        await waitFor(
          refusedCalls,
          (lines) => lines.length === 3,
          'the three refused calls',
        ),
      ).toEqual([
        `anya call ${CREATE_NOTE} tool_not_in_definition`,
        `anya call ${CREATE_NOTE} tool_not_in_definition`,
        `anya code ${BACKOFFICE_SERVER}/create_incident_note no_access`,
      ]);

      expect(await toolAudit()).toEqual([
        `anya ${BACKOFFICE_SERVER}/create_incident_note rejected no_access`,
      ]);

      expect(offered(subagent.calls[0])).toEqual(offered(anyaChat.calls[0]));
      expect(journal()).toEqual([]);

      // The run settles: the subagent and the deep agent report and Anya's chat is free again
      await waitFor(
        () => anyaApi.history(anyaThread),
        (view) => {
          const agents = treeOf(view.agents);
          return (
            view.chat.status === 'idle' &&
            view.pending.length === 0 &&
            agents.length === 2 &&
            agents.every((agent) => agent.status === 'completed') &&
            reportsOf(view).length === 1
          );
        },
        "Anya's deep agent to finish",
      );

      // 5. After approval: Gleb's mutating call waits for his decision; the administrator removes his personal right;
      //    he approves -> the answer starts a new turn without the tool: `tool_not_in_definition`, nothing reaches
      //    the fixture, no audit record
      const awaiting = await waitFor(
        () => glebApi.history(glebThread),
        (view) =>
          view.decisions.some(
            (d) => d.kind === AGENTS_TOOL_CONFIRMATION && d.status === 'open',
          ),
        "Gleb's confirmation request",
      );

      const request = awaiting.decisions.find((d) => d.status === 'open');

      expect(`${request?.server}/${request?.tool}`).toBe(
        `${BACKOFFICE_SERVER}/create_incident_note`,
      );

      await revokeFrom(harness.app, admin, { userId: gleb.id }, glebNoteRight);

      expect(
        await glebApi.decide(request?.decisionId ?? '', { approve: true }),
      ).toEqual({ outcome: 'resolved' });

      await glebChat.called(2);

      const afterApproval = await untilIdle(
        glebApi,
        glebThread,
        (view) => hasAnswer(view, 'the note waited for the decision'),
        "Gleb's chat after the refusal",
      );

      expect(toolOutcomesOf(afterApproval, 'create_incident_note')).toEqual([
        'refused tool_not_in_definition',
      ]);

      expect(
        (
          await waitFor(
            refusedCalls,
            (lines) => lines.length === 4,
            'the refused approval',
          )
        ).filter((line) => line.startsWith('gleb')),
      ).toEqual([
        `gleb call ${BACKOFFICE_SERVER}/create_incident_note tool_not_in_definition`,
      ]);

      expect(
        (await toolAudit()).filter((line) => line.startsWith('gleb')),
      ).toEqual([]);

      expect(offered(glebChat.calls[1])).toEqual([
        AGGREGATE_LOGS,
        GET_TRACE,
        SEARCH_LOGS,
        RUN_CODE,
      ]);

      expect(journal()).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'every model call - chat first call, agent start, running agent - is made only on a verdict, costs what the catalogue said before that call, and a refusal is recorded once',
    async () => {
      // Given: the case's catalogue and users
      const modelB = await catalogueModel('b', PRICES_3_15);
      // A record cannot be saved on a model outside the catalogue: it is saved first, then the model leaves
      const leftCatalogue = await catalogueModel('left-catalogue', PRICES_1_5);
      const anya = await user('int2-anya');
      const boris = await user('int2-boris');
      const dima = await user('int2-dima');
      const anyaRole = await runRole('int2-anya', [MODEL_A]);
      await anyaRole.add(anya);

      const dimaRole = await runRole('int2-dima', [MODEL_A, modelB]);
      await dimaRole.add(dima);
      const anyaApi = chatApi(harness.app, anya);
      const borisApi = chatApi(harness.app, boris);
      const dimaApi = chatApi(harness.app, dima);

      const atFirstPrice = 'INT-2 step 1: a call at the first price';
      const atSecondPrice = 'INT-2 step 1: a call at the second price';

      harness.model.script({ task: atFirstPrice }, [
        { text: 'first price', usage: SMALL_CALL },
      ]);

      harness.model.script({ task: atSecondPrice }, [
        { text: 'second price', usage: SMALL_CALL },
      ]);

      const priced = await startConversation(anyaApi, atFirstPrice);

      await untilIdle(
        anyaApi,
        priced,
        (view) => hasAnswer(view, 'first price'),
        'the call at the first price',
      );

      expect(await spendOf(harness.pool, anya.id, MODEL_A)).toEqual([0.0015]);
      const modelPath = `/admin/models/${encodeURIComponent(MODEL_A)}`;

      try {
        await expectBody(
          adminRequest('patch', modelPath, PRICES_2_10),
          200,
          CreateCatalogModelBodySchema,
        );

        await anyaApi.send(priced, atSecondPrice);

        await untilIdle(
          anyaApi,
          priced,
          (view) => hasAnswer(view, 'second price'),
          'the call at the second price',
        );

        expect(await spendOf(harness.pool, anya.id, MODEL_A)).toEqual([
          0.0015, 0.003,
        ]);
      } finally {
        // `A` is the default model of the whole file
        await expectBody(
          adminRequest('patch', modelPath, PRICES_1_5),
          200,
          CreateCatalogModelBodySchema,
        );
      }

      await untilTitled(anyaApi, priced);

      const anyaOnB = await agentOn(modelB, anya);
      const anyaOutside = await agentOn(leftCatalogue, anya);

      expect(
        (
          await adminRequest(
            'delete',
            `/admin/models/${encodeURIComponent(leftCatalogue)}`,
          )
        ).status,
      ).toBe(204);

      const { rows: rightsOnLeft } = await harness.pool.query<{
        count: number;
      }>(
        'SELECT count(*)::int AS count FROM app.access_grants WHERE model = $1',
        [leftCatalogue],
      );

      expect(rightsOnLeft[0]?.count).toBe(0);

      const startTask = 'INT-2 step 2: start agents on two models';

      harness.model.script({ task: startTask }, [
        {
          calls: [
            startAgent('agent on B', 'INT-2 step 2: work on B', anyaOnB),
            startAgent(
              'agent outside the catalogue',
              'INT-2 step 2: work outside the catalogue',
              anyaOutside,
            ),
          ],
        },
        { text: 'no agent started' },
      ]);

      const starts = await startConversation(anyaApi, startTask);

      const refusedStarts = await untilIdle(
        anyaApi,
        starts,
        (view) => hasAnswer(view, 'no agent started'),
        'the refused starts',
      );

      expect(toolOutcomesOf(refusedStarts, 'start_agent')).toEqual([
        'refused model_not_allowed',
        'refused model_not_connected',
      ]);

      expect(refusedStarts.agents).toEqual([]);

      const { rows: children } = await harness.pool.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM app.runtime_tasks WHERE owner_id = $1 AND parent_id IS NOT NULL',
        [anya.id],
      );

      expect(children[0]?.count).toBe(0);

      expect(await deniedAudit('model', { anya })).toEqual([
        `anya ${modelB} rejected model_not_allowed`,
        `anya ${leftCatalogue} rejected model_not_connected`,
      ]);

      await untilTitled(anyaApi, starts);

      const borisTask = 'INT-2 step 3: Boris writes his first message';

      harness.model.script({ task: borisTask }, [
        { text: 'a call Boris may not make' },
      ]);

      const callsBefore = harness.model.calls.length;
      const titlesBefore = titles.calls.length;
      const { id: borisThread } = await borisApi.createThread();

      const refusedStart = await expectBody(
        borisApi.raw('post', `/threads/${borisThread}/messages`, {
          text: borisTask,
          sendKey: randomUUID(),
        }),
        409,
        StartRefusedErrorSchema,
      );

      expect([refusedStart.reason, refusedStart.model]).toEqual([
        'model_not_allowed',
        MODEL_A,
      ]);

      // No conversation appeared: it exists only from an accepted first message
      expect(
        (
          await expectError(
            borisApi.raw('get', `/threads/${borisThread}/history`),
            404,
          )
        ).errorCode,
      ).toBe('THREAD_NOT_FOUND');

      expect([harness.model.calls.length, titles.calls.length]).toEqual([
        callsBefore,
        titlesBefore,
      ]);

      expect(await deniedAudit('model', { boris })).toEqual([
        `boris ${MODEL_A} rejected no_models_allowed`,
      ]);

      const dimaTask = 'INT-2 step 4: start an agent on B';
      const onB = 'INT-2 step 4: the agent on B';
      const dimaOnB = await agentOn(modelB, dima);

      harness.model.script(
        { task: dimaTask },
        [
          {
            calls: [startAgent('agent on B', onB, dimaOnB)],
          },
          { text: 'the agent started' },
        ],
        { thereafter: { text: 'the report is noted' } },
      );

      const bScript = harness.model.script({ task: onB }, [
        { text: 'B is ready' },
      ]);

      const dimaThread = await startConversation(dimaApi, dimaTask);

      const started = await untilIdle(
        dimaApi,
        dimaThread,
        (view) =>
          reportsOf(view).length === 1 &&
          view.agents.every((agent) => agent.status === 'completed'),
        "Dima's agent to report",
      );

      const agentB = agentNamed(started.agents, 'agent on B');
      expect(agentB.model).toBe(modelB);

      const reportsOfAgent = (view: ConversationView, agentId: string) =>
        reportsOf(view)
          .filter((report) => report.agentId === agentId)
          .map((report) => `${report.status} ${report.reason}`);

      const roleRightOnB = (await grantsOfRole(dimaRole.id)).find(
        (row) => row.target.kind === 'model' && row.target.model === modelB,
      );

      await removeGrant(roleRightOnB?.id ?? '');
      await dimaApi.sendToAgent(agentB.agentId, 'INT-2 step 4: go on with B');

      const failedB = await waitFor(
        () => dimaApi.agentPage(agentB.agentId),
        (page) => page.agent.status === 'failed',
        'the agent on B to fail',
      );

      expect([failedB.agent.status, failedB.agent.failureReason]).toEqual([
        'failed',
        'model_not_allowed',
      ]);

      expect(bScript.calls).toHaveLength(1);

      const afterB = await untilIdle(
        dimaApi,
        dimaThread,
        (view) => reportsOfAgent(view, agentB.agentId).length === 2,
        "the report of B's failure",
      );

      expect(reportsOfAgent(afterB, agentB.agentId)).toEqual([
        'completed null',
        'failed model_not_allowed',
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'quotas of a role and of the user add up, calls in flight finish and count, the next call of an exhausted model ends that agent with quota_exhausted, other agents and other users go on, and a message after a raise continues the conversation',
    async () => {
      // Given: Anya's `A` = `duty` 0,01 + personal 0,03; her `B` with a quota of 1; Boris's `A` = personal 0,01
      const modelB = await catalogueModel('quota-b', PRICES_3_15);
      const anya = await user('int3-anya');
      const boris = await user('int3-boris');
      const duty = await runRole('int3-duty');

      await grant(
        { roleId: duty.id },
        'allow',
        { kind: 'model', model: MODEL_A },
        0.01,
      );

      await duty.add(anya);

      const anyaQuota = await grant(
        { userId: anya.id },
        'allow',
        { kind: 'model', model: MODEL_A },
        0.03,
      );

      await grant(
        { userId: anya.id },
        'allow',
        { kind: 'model', model: modelB },
        1,
      );

      await grant(
        { userId: boris.id },
        'allow',
        { kind: 'model', model: MODEL_A },
        0.01,
      );

      const anyaApi = chatApi(harness.app, anya);
      const borisApi = chatApi(harness.app, boris);

      /** Costs of Anya's agent calls on `A` above a helper call's, by time. */
      const paidCalls = async () =>
        (await spendOf(harness.pool, anya.id, MODEL_A)).filter(
          (cost) => cost > HELPER_CALL_USD,
        );

      expect(await myModels(anya)).toMatchObject([
        {
          model: MODEL_A,
          spentUsd: 0,
          quotaUsd: 0.04,
          remainingUsd: 0.04,
          exhausted: false,
        },
        {
          model: modelB,
          spentUsd: 0,
          quotaUsd: 1,
          remainingUsd: 1,
          exhausted: false,
        },
      ]);

      // 0,01 USD of Anya on `A` that this process did not record: only a spend read from the ledger counts it
      await harness.pool.query(
        `INSERT INTO app.runtime_model_calls
           (call_id, owner_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, called_at)
         VALUES ($1, $2, $3, 10000, 0, 0, 0, 0.01, now())`,
        [randomUUID(), anya.id, MODEL_A],
      );

      const otherTask = 'INT-3 step 2: start an agent on B';
      const onB = 'INT-3 step 2: the agent on B';
      const bHeld = createLatch();
      const anyaOnB = await agentOn(modelB, anya);

      harness.model.script({ task: otherTask }, [
        {
          calls: [startAgent('agent on B', onB, anyaOnB)],
          usage: HELPER_USAGE,
        },
        { text: 'the agent on B works', usage: HELPER_USAGE },
      ]);

      // The held answer asks a tool, so the agent on `B` makes one more model call, after `A` is exhausted
      const bScript = harness.model.script({ task: onB }, [
        {
          calls: [{ tool: 'list_agents', args: {} }],
          usage: HELPER_USAGE,
          latch: bHeld,
        },
        { text: 'B is done', usage: SMALL_CALL },
      ]);

      const otherThread = await startConversation(anyaApi, otherTask);
      await bHeld.reached(1);

      await untilIdle(
        anyaApi,
        otherThread,
        (view) => hasAnswer(view, 'the agent on B works'),
        'the other conversation to wait for B',
      );

      await untilTitled(anyaApi, otherThread);

      const mainTask = 'INT-3 step 2: the main chat starts a background agent';
      const backgroundTask = 'INT-3 step 2: the background agent on A';
      const mainHeld = createLatch();
      const backgroundHeld = createLatch();

      harness.model.script({ task: mainTask }, [
        {
          calls: [startAgent('background on A', backgroundTask)],
          usage: HELPER_USAGE,
        },
        { text: 'the main answer', usage: HELD_CALL, latch: mainHeld },
      ]);

      // The background agent's held answer asks a tool, so it needs one more model call after it
      const backgroundScript = harness.model.script({ task: backgroundTask }, [
        {
          calls: [{ tool: 'list_agents', args: {} }],
          usage: HELD_CALL,
          latch: backgroundHeld,
        },
      ]);

      const mainThread = await startConversation(anyaApi, mainTask);
      await Promise.all([mainHeld.reached(1), backgroundHeld.reached(1)]);
      await untilTitled(anyaApi, mainThread);
      expect(await paidCalls()).toEqual([]);
      const callsInFlight = harness.model.calls.length;

      mainHeld.open();

      expect(
        await waitFor(
          paidCalls,
          (costs) => costs.length === 1,
          'the main call in the ledger',
        ),
      ).toEqual([0.015]);

      backgroundHeld.open();

      const ended = await waitFor(
        () => anyaApi.history(mainThread),
        (view) => view.chat.status === 'failed' && reportsOf(view).length === 1,
        'the main chat to end on the quota',
      );

      expect(await paidCalls()).toEqual([0.015, 0.015]);
      expect(hasAnswer(ended, 'the main answer')).toBe(true);

      expect([ended.chat.status, ended.chat.failureReason]).toEqual([
        'failed',
        'quota_exhausted',
      ]);

      const background = agentNamed(ended.agents, 'background on A');

      expect([background.status, background.failureReason]).toEqual([
        'failed',
        'quota_exhausted',
      ]);

      expect(
        reportsOf(ended).map((report) => `${report.status} ${report.reason}`),
      ).toEqual(['failed quota_exhausted']);

      expect(backgroundScript.calls).toHaveLength(1);

      bHeld.open();

      const other = await waitFor(
        () => anyaApi.history(otherThread),
        (view) => view.chat.status === 'failed',
        'the other conversation to end on the quota',
      );

      expect([other.chat.status, other.chat.failureReason]).toEqual([
        'failed',
        'quota_exhausted',
      ]);

      expect(agentNamed(other.agents, 'agent on B').status).toBe('completed');
      expect(bScript.calls).toHaveLength(2);
      expect(harness.model.calls.length).toBe(callsInFlight + 1);

      expect(await spendOf(harness.pool, anya.id, modelB)).toEqual([
        0.000018, 0.0045,
      ]);

      expect(await paidCalls()).toEqual([0.015, 0.015]);

      expect(await deniedAudit('model', { anya })).toEqual([
        `anya ${MODEL_A} rejected quota_exhausted`,
        `anya ${MODEL_A} rejected quota_exhausted`,
        `anya ${MODEL_A} rejected quota_exhausted`,
      ]);

      const { month } = await expectBody(
        apiRequest(harness.app, anya, 'get', '/access/models'),
        200,
        MyModelsSchema,
      );

      expect(quotaRefusals(anya.id)).toEqual([
        { spentUsd: 0.04003, quotaUsd: 0.04, month },
        { spentUsd: 0.04003, quotaUsd: 0.04, month },
        { spentUsd: 0.04003, quotaUsd: 0.04, month },
      ]);

      expect(await myModels(anya)).toMatchObject([
        {
          model: MODEL_A,
          spentUsd: 0.04003,
          quotaUsd: 0.04,
          remainingUsd: 0,
          exhausted: true,
        },
        {
          model: modelB,
          spentUsd: 0.004518,
          quotaUsd: 1,
          remainingUsd: 0.995482,
          exhausted: false,
        },
      ]);

      // 4. Isolation between users: Boris's chat on `A` answers while Anya's `A` is exhausted; his spend is his own
      // No Cyrillic in the text: the title of a Cyrillic first message must be Cyrillic, and the title script answers in Latin
      const borisTask = "INT-3 step 4: Boris's own question";

      harness.model.script({ task: borisTask }, [
        { text: 'Boris is answered', usage: HELPER_USAGE },
      ]);

      const borisThread = await startConversation(borisApi, borisTask);

      await untilIdle(
        borisApi,
        borisThread,
        (view) => hasAnswer(view, 'Boris is answered'),
        "Boris's answer",
      );

      await untilTitled(borisApi, borisThread);

      expect(await myModels(boris)).toMatchObject([
        {
          model: MODEL_A,
          spentUsd: 0.000012,
          quotaUsd: 0.01,
          remainingUsd: 0.009988,
          exhausted: false,
        },
      ]);

      expect(await deniedAudit('model', { boris })).toEqual([]);

      const callsBeforeMessage = harness.model.calls.length;
      const stillExhausted = 'INT-3 step 5: are you there?';
      await anyaApi.send(mainThread, stillExhausted);

      await waitFor(
        () => deniedAudit('model', { anya }),
        (rows) => rows.length === 4,
        'the fourth quota record',
      );

      const refusedAgain = await waitFor(
        () => anyaApi.history(mainThread),
        (view) =>
          view.chat.status === 'failed' &&
          view.entries.some(
            (entry) =>
              entry.kind === 'user_message' &&
              entry.content.text === stillExhausted,
          ),
        'the main chat to fail again',
      );

      expect([
        refusedAgain.chat.status,
        refusedAgain.chat.failureReason,
      ]).toEqual(['failed', 'quota_exhausted']);

      expect(harness.model.calls.length).toBe(callsBeforeMessage);

      expect((await myModels(anya))[0]).toMatchObject({
        model: MODEL_A,
        spentUsd: 0.04003,
        quotaUsd: 0.04,
        remainingUsd: 0,
        exhausted: true,
      });

      const raised = await expectBody(
        adminRequest('patch', `/admin/grants/${anyaQuota.id}`, { quotaUsd: 1 }),
        200,
        GrantSchema,
      );

      expect([raised.id, raised.quotaUsd]).toEqual([anyaQuota.id, 1]);
      const continueTask = 'INT-3 step 6: continue, please';

      const continued = harness.model.script({ task: continueTask }, [
        { text: 'continued after the raise', usage: SMALL_CALL },
      ]);

      await anyaApi.send(mainThread, continueTask);

      await untilIdle(
        anyaApi,
        mainThread,
        (view) => hasAnswer(view, 'continued after the raise'),
        'the continuation',
      );

      expect(continued.calls).toHaveLength(1);

      // The continued call carries the conversation so far, not only the new message
      const seen = (continued.calls[0]?.messages ?? []).flatMap((message) =>
        message.role === 'tool'
          ? []
          : [
              `${message.role}: ${message.role === 'user' ? typedText(message.content) : message.content}`,
            ],
      );

      expect(seen).toEqual(
        expect.arrayContaining([
          `user: ${mainTask}`,
          'assistant: the main answer',
          `user: ${stillExhausted}`,
        ]),
      );

      expect(seen.at(-1)).toBe(`user: ${continueTask}`);
      expect(harness.model.calls.length).toBe(callsBeforeMessage + 1);
      expect(await paidCalls()).toEqual([0.015, 0.015, 0.0015]);

      expect(await myModels(anya)).toMatchObject([
        {
          model: MODEL_A,
          spentUsd: 0.04153,
          quotaUsd: 1.01,
          remainingUsd: 0.96847,
          exhausted: false,
        },
        {
          model: modelB,
          spentUsd: 0.004518,
          quotaUsd: 1,
          remainingUsd: 0.995482,
          exhausted: false,
        },
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});
