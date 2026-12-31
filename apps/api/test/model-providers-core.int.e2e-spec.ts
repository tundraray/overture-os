import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  createLatch,
  type ScriptedToolCall,
} from '@overture-os/agents/testing';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  AdminUserSummarySchema,
  AGENTS_BRIEF_CONFIRMATION,
  ApiErrorSchema,
  CatalogModelSchema,
  LibraryChoicesSchema,
  ModelDefaultsSchema,
  ModelProviderCheckSchema,
  ModelProviderViewSchema,
  MyModelsSchema,
  RecordDetailSchema,
  StartRefusedErrorSchema,
  type ModelDefaults,
  type ModelProviderView,
  type MyModel,
  type RecordDetail,
} from '@overture-os/contracts';
import { createDatabase, type DatabaseConnection } from '@overture-os/db';
import { databaseUrl, waitFor } from '@overture-os/db/testing';

import {
  addModel,
  allowRole,
  grantTo,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runEmbeddingModel,
  runModel,
  useRunModels,
} from './support/access';
import { chatApi, expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  agentBody,
  BUILTIN,
  createRecord,
  deepAgentBody,
  getRecord,
  recordName,
} from './support/library';
import { runName } from './support/mcp-servers';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  type Method,
  type Session,
} from './support/session';

/** Bound of a case and of the hooks; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;
const RUN_CHAT_MODEL = runModel('mp-chat');
const RUN_EMBEDDING_MODEL = runEmbeddingModel('mp-embed');

/** the provider the administrator keys and re-keys, and the one another instance wrote straight into the table. */
const KEYED_PROVIDER = runName('mp-key');
const OTHER_INSTANCE_PROVIDER = runName('mp-other');
/** the provider with two catalogue models. */
const DELETE_PROVIDER = runName('mp-delete');
const DELETE_MODEL_A = `${DELETE_PROVIDER}/chat-a`;
const DELETE_MODEL_B = `${DELETE_PROVIDER}/chat-b`;
/** a Gemini provider of the case with one chat model, made missing, disabled and keyless in turn. */
const REFUSE_PROVIDER = runName('mp-refuse');
const REFUSE_MODEL = `${REFUSE_PROVIDER}/chat-refuse`;
/** the default embedding model of the case (1 USD per million input tokens, 4 dimensions) and Sonnet with a spent quota. */
const INT5_EMBEDDING_MODEL = runEmbeddingModel('mp-embed5');
const INT5_SONNET = runModel('mp-sonnet5');
/** the default chat model before and after the change. */
const INT7_HAIKU = runModel('mp-haiku7');
const INT7_SONNET = runModel('mp-sonnet7');

/** three models added in one request, and the model already in the catalogue that refuses the first try. */
const BATCH_MODELS = [
  runModel('mc-batch-a'),
  runModel('mc-batch-b'),
  runModel('mc-batch-c'),
];

const BATCH_TAKEN_MODEL = runModel('mc-batch-taken');

const CASE_PROVIDERS = [
  KEYED_PROVIDER,
  OTHER_INSTANCE_PROVIDER,
  DELETE_PROVIDER,
  REFUSE_PROVIDER,
];

const CASE_MODELS = [
  RUN_CHAT_MODEL,
  RUN_EMBEDDING_MODEL,
  DELETE_MODEL_A,
  DELETE_MODEL_B,
  REFUSE_MODEL,
  INT5_EMBEDDING_MODEL,
  INT5_SONNET,
  INT7_HAIKU,
  INT7_SONNET,
  ...BATCH_MODELS,
  BATCH_TAKEN_MODEL,
];

/**
 * Fake keys, one set per case so a leak names its case; each ends in distinct last four characters. They reach no
 * real provider: the keyed providers point at the double, the others are never called.
 */
const INT2_FIRST_KEY = 'int2-fake-key-first-A1b2';
const INT2_SECOND_KEY = 'int2-fake-key-second-C3d4';
const INT2_OTHER_INSTANCE_KEY = 'int2-fake-key-other-instance-E5f6';
const INT6_DELETE_KEY = 'int6-fake-key-delete-L1m2';
const INT4_REFUSE_KEY = 'int4-fake-key-refuse-N3p4';

/** The mark `AuditLog` writes for any field with a secret name (`apiKey`), never the value. */
const SECRET_CHANGED = 'secret_changed';
const REDACTED = '[redacted]';

/** One `app.audit_events` row of a model provider as the assertions read it. */
interface ProviderAuditRow {
  kind: string;
  actor: string;
  before: unknown;
  after: unknown;
  outcome: string;
}

/** 409 MODEL_PROVIDER_HAS_MODELS carries the number of catalogue models. */
const ProviderHasModelsErrorSchema = ApiErrorSchema.extend({
  count: z.number().int(),
});

/** One console line of the app logger (`consoleSink`: a JSON record) carrying a nested text field. */
const ProbeLineSchema = z.object({
  message: z.string(),
  fields: z.object({ detail: z.object({ text: z.string() }) }),
});

/** The console line of a refused start (`agents start refused`): the owner, the reason and the refused model. */
const StartRefusedLineSchema = z.object({
  message: z.literal('agents start refused'),
  fields: z.object({
    ownerId: z.string(),
    outcome: z.string(),
    refusedModel: z.string().nullable(),
  }),
});

/** One `app.runtime_model_calls` row as the assertions read it; `costUsd` as a number. */
interface LedgerRow {
  ownerId: string | null;
  taskId: string | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
}

/** A deep agent record body whose deep agent and subagent have no model of their own (`null`: the default at the start). */
function nullModelDeepAgent(name: string) {
  const body = deepAgentBody(name, RUN_CHAT_MODEL, [{ model: null }]);
  return { ...body, content: { ...body.content, model: null } };
}

/** A provider address on this machine: every request is answered 401 with the Gemini key it carried, which it keeps. */
interface ProviderDouble {
  readonly url: string;
  /** The `x-goog-api-key` of every request received, in order. */
  readonly keys: readonly string[];
  close(): Promise<void>;
}

async function startProviderDouble(): Promise<ProviderDouble> {
  const keys: string[] = [];

  const server = createServer((request, response) => {
    const key = String(request.headers['x-goog-api-key'] ?? '');
    keys.push(key);
    response.writeHead(401, { 'content-type': 'text/plain' });
    response.end(`rejected key ${key}`);
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the provider double listens on no TCP port');
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    keys,
    close: () => {
      // The app's fetch keeps its socket alive; without this `close` waits for it to time out.
      server.closeAllConnections();
      return new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

/**
 * Puts the built-in `chat` record on the default chat model (`model: null`, as seeded) through the panel, so a
 * conversation start reads the default; returns the restore that gives it back the model it had.
 */
async function chatRecordOnDefaultModel(
  app: INestApplication<App>,
  admin: Session,
): Promise<() => Promise<void>> {
  const path = `/admin/library/${BUILTIN.chat.id}`;

  const putModel = async (model: string | null) => {
    const record = await expectBody(
      apiRequest(app, admin, 'get', path),
      200,
      RecordDetailSchema,
    );

    if (record.kind !== 'agent') {
      throw new Error('the built-in chat record is not an agent record');
    }

    await expectBody(
      apiRequest(app, admin, 'put', path, {
        kind: 'agent',
        name: record.name,
        description: record.description,
        version: record.version,
        content: { ...record.content, model },
      }),
      200,
      RecordDetailSchema,
    );

    return record.content.model;
  };

  const former = await putModel(null);

  return async () => {
    if (former !== null) await putModel(former);
  };
}

describe('model-providers / core - API integration (real AppModule + real Postgres, scripted model and embedding seams)', () => {
  let harness: TestApp;
  /** The test's own pool: cleanup after the app is closed. */
  let database: DatabaseConnection;
  let double: ProviderDouble;
  let admin: Session;
  /** A user without the admin right. */
  let user: Session;
  /** Gives the platform back its default models (`useRunModels`); run in `afterAll` while the app is up. */
  let restoreModels: (() => Promise<void>) | undefined;
  /** Gives the `chat` record back its model; run in `afterAll` while the app is up. */
  let restoreChatRecord: (() => Promise<void>) | undefined;
  const userIds: string[] = [];
  const roleIds: string[] = [];

  beforeAll(async () => {
    database = createDatabase({
      connectionString: databaseUrl(),
      poolMax: 2,
    });

    double = await startProviderDouble();
    harness = await createTestApp({ captureLog: true, workers: true });
    const { app } = harness;

    admin = await seedSuperAdmin(
      app,
      `e2e-mp-admin-${randomUUID().slice(0, 8)}`,
    );

    userIds.push(admin.id);
    user = await createUser(app, admin);
    userIds.push(user.id);

    restoreModels = await useRunModels(app, admin, {
      chat: { id: RUN_CHAT_MODEL, ...HAIKU_TEST_PRICES },
      embedding: {
        id: RUN_EMBEDDING_MODEL,
        inputUsdPerMTok: 0.02,
        dimensions: 8,
      },
    });

    restoreChatRecord = await chatRecordOnDefaultModel(app, admin);
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    try {
      try {
        await restoreChatRecord?.();
      } finally {
        await restoreModels?.();
      }
    } finally {
      await harness?.close();
      await double?.close();

      // The models first: the foreign key refuses to delete a provider while catalogue rows name it.
      await removeRunRows(database.pool, {
        models: CASE_MODELS,
        roles: roleIds,
        users: userIds,
      });

      await database.pool.query(
        'DELETE FROM app.runtime_model_calls WHERE owner_id IS NULL AND model = ANY($1::text[])',
        [CASE_MODELS],
      );

      await database.pool.query(
        'DELETE FROM app.model_providers WHERE name = ANY($1::text[])',
        [CASE_PROVIDERS],
      );

      await database.close();
    }
  }, TEST_TIMEOUT_MS);

  /** `GET /api/admin/model-providers` as the administrator. */
  const providerList = (): Promise<ModelProviderView[]> =>
    expectBody(
      apiRequest(harness.app, admin, 'get', '/admin/model-providers'),
      200,
      z.array(ModelProviderViewSchema),
    );

  /** The provider of the list by its name; a missing one fails the test. */
  const providerView = async (name: string): Promise<ModelProviderView> => {
    const view = (await providerList()).find(
      (provider) => provider.name === name,
    );

    if (view === undefined) throw new Error(`provider ${name} is not listed`);

    return view;
  };

  /** The names of the providers. */
  const providerNames = async (): Promise<string[]> =>
    (await providerList()).map((view) => view.name);

  /** `GET /api/admin/model-defaults` as the administrator. */
  const modelDefaults = (): Promise<ModelDefaults> =>
    expectBody(
      apiRequest(harness.app, admin, 'get', '/admin/model-defaults'),
      200,
      ModelDefaultsSchema,
    );

  /** The audit rows of one provider, in the order written. */
  const providerAudit = async (name: string): Promise<ProviderAuditRow[]> => {
    const { rows } = await database.pool.query<ProviderAuditRow>(
      `SELECT kind, actor, before, after, outcome FROM app.audit_events
        WHERE object_type = 'model_provider' AND object_id = $1 ORDER BY at, id`,
      [name],
    );

    return rows;
  };

  /** `PUT /api/admin/model-defaults` as the administrator: `change` over the current choice. */
  const putDefaults = async (
    change: Partial<Pick<ModelDefaults, 'chatModel' | 'embeddingModel'>>,
  ): Promise<void> => {
    const { chatModel, embeddingModel } = await modelDefaults();

    await expectBody(
      apiRequest(harness.app, admin, 'put', '/admin/model-defaults', {
        chatModel,
        embeddingModel,
        ...change,
      }),
      200,
      ModelDefaultsSchema,
    );
  };

  /** A new user of the case in a new role of the run that allows `models` (no servers). */
  const userAllowed = async (
    role: string,
    models: readonly string[],
  ): Promise<Session> => {
    const allowed = await allowRole(harness.app, admin, {
      name: role,
      models,
      servers: [],
    });

    roleIds.push(allowed.id);
    const session = await createUser(harness.app, admin);
    userIds.push(session.id);
    await allowed.add(session);
    return session;
  };

  /** The ledger rows of `ownerId` (`null` — the platform's; on `model` when given), largest input first. */
  const ledgerRows = async (
    ownerId: string | null,
    model?: string,
  ): Promise<LedgerRow[]> => {
    const { rows } = await database.pool.query<
      Omit<LedgerRow, 'costUsd'> & { costUsd: string }
    >(
      `SELECT owner_id AS "ownerId", task_id AS "taskId", model, input_tokens AS "inputTokens",
              output_tokens AS "outputTokens", cache_read_tokens AS "cacheReadTokens",
              cache_write_tokens AS "cacheWriteTokens", cost_usd AS "costUsd"
         FROM app.runtime_model_calls
        WHERE owner_id IS NOT DISTINCT FROM $1::uuid AND ($2::text IS NULL OR model = $2)
        ORDER BY input_tokens DESC, called_at`,
      [ownerId, model ?? null],
    );

    return rows.map((row) => ({ ...row, costUsd: Number(row.costUsd) }));
  };

  it(
    'a provider key set or replaced while the server runs is in no API response, no audit row and no log line',
    async () => {
      const { app } = harness;
      const keys = [INT2_FIRST_KEY, INT2_SECOND_KEY, INT2_OTHER_INSTANCE_KEY];
      /** The raw text of every API response of the case (row 1 scans them). */
      const answers: string[] = [];

      const call = async (
        method: Method,
        path: string,
        body?: object,
      ): Promise<Response> => {
        const response = await apiRequest(app, admin, method, path, body);
        answers.push(response.text);
        return response;
      };

      const view = (response: Promise<Response>, status: number) =>
        expectBody(response, status, ModelProviderViewSchema);

      const keyShown = (shown: ModelProviderView | undefined) => [
        shown?.apiKeySet,
        shown?.apiKeyLast4,
      ];

      const path = `/admin/model-providers/${KEYED_PROVIDER}`;
      const logger = app.get<Logger>(LOGGER);

      /** The one captured console line holding `marker`, parsed. */
      const probeLine = (marker: string) => {
        const lines = harness.log.filter((line) => line.includes(marker));
        expect(lines).toHaveLength(1);
        return ProbeLineSchema.parse(JSON.parse(lines[0] ?? ''));
      };

      // Row 1 - When: the administrator adds a Gemini provider with K1 (at the double's address), replaces K1 with K2, lists it
      const created = await view(
        call('post', '/admin/model-providers', {
          name: KEYED_PROVIDER,
          kind: 'gemini',
          baseUrl: double.url,
          apiKey: INT2_FIRST_KEY,
        }),
        201,
      );

      const replaced = await view(
        call('patch', path, { apiKey: INT2_SECOND_KEY }),
        200,
      );

      const listed = (
        await expectBody(
          call('get', '/admin/model-providers'),
          200,
          z.array(ModelProviderViewSchema),
        )
      ).find((provider) => provider.name === KEYED_PROVIDER);

      // Then: only «set» and the last four characters of the current key
      expect([keyShown(created), keyShown(replaced), keyShown(listed)]).toEqual(
        [
          [true, 'A1b2'],
          [true, 'C3d4'],
          [true, 'C3d4'],
        ],
      );

      // When: the connection check sends K2 to the double, which echoes it in its 401 body
      const check = await expectBody(
        call('post', `${path}/check`),
        200,
        ModelProviderCheckSchema,
      );

      // Then: the double did receive K2, and the check's message carries the mask instead
      expect(double.keys.at(-1)).toBe(INT2_SECOND_KEY);

      expect(check).toEqual({
        result: 'key_rejected',
        message: `401 rejected key ${REDACTED}`,
      });

      // When: `apiKey: null` removes the key
      const removed = await view(call('patch', path, { apiKey: null }), 200);

      expect([...keyShown(removed), removed.state]).toEqual([
        false,
        null,
        'key_missing',
      ]);

      // Then: no response of the case holds either key, searched as text
      expect(
        answers.filter((text) => keys.some((key) => text.includes(key))),
      ).toEqual([]);

      // Row 2 - Then: one `admin_change` per change, the key a mark in before and after, never a value
      const provider = {
        name: KEYED_PROVIDER,
        kind: 'gemini',
        baseUrl: double.url,
        enabled: true,
      };

      const keyMarked = { ...provider, apiKey: SECRET_CHANGED };

      const change = (before: unknown, after: unknown): ProviderAuditRow => ({
        kind: 'admin_change',
        actor: admin.id,
        before,
        after,
        outcome: 'ok',
      });

      expect(await providerAudit(KEYED_PROVIDER)).toEqual([
        change(null, keyMarked),
        change(keyMarked, keyMarked),
        change(keyMarked, keyMarked),
      ]);

      // And: no audit row at all holds a key of the case
      const auditHolding = async (key: string) =>
        (
          await database.pool.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM app.audit_events
              WHERE strpos(concat_ws(' ', object_id, before::text, after::text, reason), $1) > 0`,
            [key],
          )
        ).rows[0]?.count;

      expect([
        await auditHolding(INT2_FIRST_KEY),
        await auditHolding(INT2_SECOND_KEY),
      ]).toEqual([0, 0]);

      // Row 3 - When: the app's logger writes K1 (replaced) and K2 (set at run time, now removed) in the message and a nested field
      logger.info(
        `int-2 row 3 probe: first ${INT2_FIRST_KEY} second ${INT2_SECOND_KEY}`,
        {
          detail: {
            text: `first ${INT2_FIRST_KEY} second ${INT2_SECOND_KEY}`,
          },
        },
      );

      // Then: the console line has the mask in both places
      const row3 = probeLine('int-2 row 3 probe');

      expect([row3.message, row3.fields.detail.text]).toEqual([
        `int-2 row 3 probe: first ${REDACTED} second ${REDACTED}`,
        `first ${REDACTED} second ${REDACTED}`,
      ]);

      // Row 4 - When: another instance wrote a provider row with K3 straight into the table, and this one reads it
      await harness.pool.query(
        `INSERT INTO app.model_providers (name, kind, api_key) VALUES ($1, 'gemini', $2)`,
        [OTHER_INSTANCE_PROVIDER, INT2_OTHER_INSTANCE_KEY],
      );

      const otherView = (await harness.agents.providers.list()).find(
        (provider) => provider.name === OTHER_INSTANCE_PROVIDER,
      );

      expect([otherView?.apiKeySet, otherView?.apiKeyLast4]).toEqual([
        true,
        'E5f6',
      ]);

      expect(JSON.stringify(otherView)).not.toContain(INT2_OTHER_INSTANCE_KEY);

      logger.info(`int-2 row 4 probe: ${INT2_OTHER_INSTANCE_KEY}`, {
        detail: { text: `other ${INT2_OTHER_INSTANCE_KEY}` },
      });

      // Then: the read fed the mask - the next line has it in both places
      const row4 = probeLine('int-2 row 4 probe');

      expect([row4.message, row4.fields.detail.text]).toEqual([
        `int-2 row 4 probe: ${REDACTED}`,
        `other ${REDACTED}`,
      ]);

      // And: no captured console line of the process holds any key of the case
      expect(
        harness.log.filter((line) => keys.some((key) => line.includes(key))),
      ).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a list with a taken id adds no model and names it; the same list without it adds all three, each audited',
    async () => {
      const { app } = harness;

      const chatModel = (id: string) => ({
        purpose: 'chat',
        id,
        name: id,
        prices: HAIKU_TEST_PRICES.prices,
        longContext: null,
      });

      const addedIds = [...BATCH_MODELS, BATCH_TAKEN_MODEL];

      const auditedIds = async () => {
        const { rows } = await database.pool.query<{ objectId: string }>(
          `SELECT object_id AS "objectId" FROM app.audit_events
            WHERE kind = 'admin_change' AND object_type = 'model' AND actor = $1 AND object_id = ANY($2)`,
          [admin.id, addedIds],
        );

        // The rows of one transaction share its time: compared as a sorted list.
        return rows.map((row) => row.objectId).sort();
      };

      const catalogueIds = async () => {
        const catalogue = await expectBody(
          apiRequest(app, admin, 'get', '/admin/models'),
          200,
          z.array(CatalogModelSchema),
        );

        return catalogue
          .map((model) => model.id)
          .filter((id) => addedIds.includes(id));
      };

      // Given: one model already in the catalogue
      await addModel(app, admin, {
        id: BATCH_TAKEN_MODEL,
        ...HAIKU_TEST_PRICES,
      });

      // When: the administrator adds three models with the taken one last
      const refused = await apiRequest(app, admin, 'post', '/admin/models', {
        models: [...BATCH_MODELS.slice(0, 2), BATCH_TAKEN_MODEL].map(chatModel),
      });

      // Then: 409 naming the taken model, and neither model before it is in the catalogue or the audit
      expect([refused.status, refused.body]).toEqual([
        409,
        expect.objectContaining({
          errorCode: 'MODEL_ID_TAKEN',
          model: BATCH_TAKEN_MODEL,
        }),
      ]);

      expect(await catalogueIds()).toEqual([BATCH_TAKEN_MODEL]);
      expect(await auditedIds()).toEqual([BATCH_TAKEN_MODEL]);

      // When: the administrator adds three free models
      const added = await expectBody(
        apiRequest(app, admin, 'post', '/admin/models', {
          models: BATCH_MODELS.map(chatModel),
        }),
        201,
        z.array(CatalogModelSchema),
      );

      // Then: all three, in the order of the request, are in the catalogue, each with one admin_change
      expect(added.map((model) => model.id)).toEqual(BATCH_MODELS);
      expect((await catalogueIds()).sort()).toEqual([...addedIds].sort());
      expect(await auditedIds()).toEqual([...addedIds].sort());
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a disabled or keyless provider refuses a start and fails a running agent with the named reason, writes no access_denied row and sends no model call',
    async () => {
      const { app } = harness;
      const providerPath = `/admin/model-providers/${REFUSE_PROVIDER}`;

      const registerProvider = () =>
        expectBody(
          apiRequest(app, admin, 'post', '/admin/model-providers', {
            name: REFUSE_PROVIDER,
            kind: 'gemini',
            apiKey: INT4_REFUSE_KEY,
          }),
          201,
          ModelProviderViewSchema,
        );

      const patchProvider = (body: object) =>
        expectBody(
          apiRequest(app, admin, 'patch', providerPath, body),
          200,
          ModelProviderViewSchema,
        );

      // Given: a keyed Gemini provider of the case with a chat model, and Anna allowed that model; the `chat` record is on the default
      await registerProvider();
      await addModel(app, admin, { id: REFUSE_MODEL, ...HAIKU_TEST_PRICES });
      const anya = await userAllowed('mp-int4', [REFUSE_MODEL]);
      const anyaApi = chatApi(app, anya);

      /** The first message of a new conversation, refused 409: the conversation and `[errorCode, reason, model]`. */
      const refusedFirstMessage = async (text: string) => {
        const { id } = await anyaApi.createThread();

        const refusal = await expectBody(
          anyaApi.raw('post', `/threads/${id}/messages`, {
            text,
            sendKey: randomUUID(),
          }),
          409,
          StartRefusedErrorSchema,
        );

        return {
          thread: id,
          refusal: [refusal.errorCode, refusal.reason, refusal.model],
        };
      };

      const modelCallsBefore = harness.model.calls.length;

      // Row 1 - When: no chat model is chosen by default, and Anna writes the first message of a conversation
      await putDefaults({ chatModel: null });

      const notConfigured = await refusedFirstMessage(
        'INT-4 row 1: the first message with no default chat model',
      );

      // Then: refused `model_not_configured` with no model; no conversation appeared
      expect(notConfigured.refusal).toEqual([
        'START_REFUSED',
        'model_not_configured',
        null,
      ]);

      expect(
        (
          await expectError(
            anyaApi.raw('get', `/threads/${notConfigured.thread}/history`),
            404,
          )
        ).errorCode,
      ).toBe('THREAD_NOT_FOUND');

      // Row 2 - Given: the case's model is the default chat model
      await putDefaults({ chatModel: REFUSE_MODEL });
      // When: the provider is disabled - then enabled again
      await patchProvider({ enabled: false });

      const disabled = await refusedFirstMessage(
        'INT-4 row 2: the provider is disabled',
      );

      await patchProvider({ enabled: true });
      // When: the Gemini provider has no key - then gets it back
      await patchProvider({ apiKey: null });

      const keyless = await refusedFirstMessage(
        'INT-4 row 2: the provider has no key',
      );

      await patchProvider({ apiKey: INT4_REFUSE_KEY });

      // Then: each start is refused with the provider's reason and the model
      expect([disabled.refusal, keyless.refusal]).toEqual([
        ['START_REFUSED', 'provider_disabled', REFUSE_MODEL],
        ['START_REFUSED', 'provider_key_missing', REFUSE_MODEL],
      ]);

      // And: rows 1 and 2 sent no model call
      expect(harness.model.calls.length).toBe(modelCallsBefore);

      // And: each refusal is in the log with its reason and model
      const refusalsLogged = harness.log
        .filter(
          (line) =>
            line.includes('agents start refused') && line.includes(anya.id),
        )
        .map((line) => StartRefusedLineSchema.parse(JSON.parse(line)).fields)
        .map((fields) => [fields.outcome, fields.refusedModel]);

      expect(refusalsLogged).toEqual([
        ['model_not_configured', null],
        ['provider_disabled', REFUSE_MODEL],
        ['provider_key_missing', REFUSE_MODEL],
      ]);

      // Row 3 - readiness is checked before the call reaches the scripted model, so the run is held at the answer of its FIRST
      // call, which asks for a second call (`list_agents`); the provider changes while it is held.
      /** Runs a conversation to its end with `change` made to the provider while the first answer is held. */
      const runWithProviderChange = async (text: string, change: object) => {
        const latch = createLatch();

        const script = harness.model.script({ task: text }, [
          { calls: [{ tool: 'list_agents', args: {} }], latch },
          { text: `${text}: an answer the provider must never be asked for` },
        ]);

        const { id: thread } = await anyaApi.createThread();

        try {
          await anyaApi.send(thread, text);
          await latch.reached(1);
          await patchProvider(change);
        } finally {
          latch.open();
        }

        const ended = await waitFor(
          () => anyaApi.history(thread),
          (view) =>
            view.chat.status === 'failed' || view.chat.status === 'idle',
          `the end of the run "${text}"`,
        );

        return {
          chat: [ended.chat.status, ended.chat.failureReason, ended.chat.model],
          modelCalls: script.calls.map((call) => call.model),
        };
      };

      // When: the administrator disables the provider mid-run; then, on a new run, removes its key mid-run
      const disabledMidRun = await runWithProviderChange(
        'INT-4 row 3: the provider is disabled mid-run',
        { enabled: false },
      );

      await patchProvider({ enabled: true });

      const keylessMidRun = await runWithProviderChange(
        'INT-4 row 3: the key is removed mid-run',
        { apiKey: null },
      );

      // Then: each run failed with the named provider reason, not `model_error`; the scripted model got the first call only
      expect([disabledMidRun, keylessMidRun]).toEqual([
        {
          chat: ['failed', 'provider_disabled', REFUSE_MODEL],
          modelCalls: [REFUSE_MODEL],
        },
        {
          chat: ['failed', 'provider_key_missing', REFUSE_MODEL],
          modelCalls: [REFUSE_MODEL],
        },
      ]);

      // Row 4 - Then: no `access_denied` record for Anna across rows 1-3 - a provider refusal is not a rights refusal
      const denied = await database.pool.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM app.audit_events WHERE kind = 'access_denied' AND actor = $1`,
        [anya.id],
      );

      expect(denied.rows[0]?.count).toBe(0);

      // And: the ledger holds the two answered first calls of row 3 (1000 input and 100 output tokens at Haiku's prices)
      // and nothing for a refused start or a call failed before its request
      expect(
        (await ledgerRows(anya.id)).map((row) => [
          row.model,
          row.taskId !== null,
          row.inputTokens,
          row.outputTokens,
          row.costUsd,
        ]),
      ).toEqual([
        [REFUSE_MODEL, true, 1000, 100, 0.00015],
        [REFUSE_MODEL, true, 1000, 100, 0.00015],
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'embeddings are charged to the starter without grant or quota, refused for a disabled user, and recorded as platform spend when no user is named',
    async () => {
      const { app } = harness;
      const logger = app.get<Logger>(LOGGER);

      const embed = (ownerId: string | null, texts: readonly string[]) =>
        harness.agents.embeddings.embed({
          texts,
          inputType: 'document',
          ownerId,
          taskId: null,
          signal: new AbortController().signal,
          logger,
        });

      /** The requests the embedding double received since `start`: `[model, texts, dimensions]`. */
      const requestsSince = (start: number) =>
        harness.embeddings.calls
          .slice(start)
          .map((call) => [call.model, call.texts.length, call.dimensions]);

      /** `GET /api/spend` of the user: the month's cost. */
      const monthSpend = async (session: Session) =>
        (await chatApi(app, session).spend()).costUsd;

      /** One ledger row of an embedding batch on the case's model: input tokens only, at 1 USD per million. */
      const batchRow = (
        ownerId: string | null,
        inputTokens: number,
        costUsd: number,
      ) => ({
        ownerId,
        taskId: null,
        model: INT5_EMBEDDING_MODEL,
        inputTokens,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd,
      });

      // Given: the case's embedding model (1 USD per million input tokens, 4 dimensions) is the default
      await addModel(app, admin, {
        purpose: 'embedding',
        id: INT5_EMBEDDING_MODEL,
        inputUsdPerMTok: 1,
        dimensions: 4,
      });

      await putDefaults({ embeddingModel: INT5_EMBEDDING_MODEL });
      // And: Anna has no grant on it, and her Sonnet quota of 0.01 USD is spent by an earlier call; Boris is another user
      await addModel(app, admin, { id: INT5_SONNET, ...HAIKU_TEST_PRICES });
      const anya = await createUser(app, admin);
      userIds.push(anya.id);
      const boris = await createUser(app, admin);
      userIds.push(boris.id);

      await grantTo(
        app,
        admin,
        { userId: anya.id },
        {
          effect: 'allow',
          target: { kind: 'model', model: INT5_SONNET },
          quotaUsd: 0.01,
        },
      );

      await database.pool.query(
        `INSERT INTO app.runtime_model_calls
           (call_id, owner_id, task_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
         VALUES ($1, $2, NULL, $3, 0, 0, 0, 0, 0.01)`,
        [randomUUID(), anya.id, INT5_SONNET],
      );

      const sonnetOfAnya = async (): Promise<MyModel | undefined> =>
        (
          await expectBody(
            apiRequest(app, anya, 'get', '/access/models'),
            200,
            MyModelsSchema,
          )
        ).models.find((entry) => entry.model === INT5_SONNET);

      const sonnetBefore = await sonnetOfAnya();

      expect([sonnetBefore?.spentUsd, sonnetBefore?.exhausted]).toEqual([
        0.01,
        true,
      ]);

      // Row A - When: platform code asks vectors of 101 texts (lengths 1..101) on Anna's behalf
      const texts = Array.from({ length: 101 }, (_, index) =>
        'x'.repeat(index + 1),
      );

      const anyaSpendBefore = await monthSpend(anya);
      const requestsBeforeA = harness.embeddings.calls.length;
      const vectors = await embed(anya.id, texts);

      // Then: a vector per text in the texts' order, of unit length, with the model's id (the double answers a text of
      // length L with L, L+1, L+2, L+3)
      const unitVector = (length: number) => {
        const raw = [length, length + 1, length + 2, length + 3];
        const norm = Math.hypot(...raw);
        return raw.map((value) => value / norm);
      };

      expect(vectors).toEqual({
        kind: 'vectors',
        vectors: texts.map((text) => unitVector(text.length)),
        model: INT5_EMBEDDING_MODEL,
        dimensions: 4,
      });

      // And: two requests - a batch of 100 and a batch of 1
      expect(requestsSince(requestsBeforeA)).toEqual([
        [INT5_EMBEDDING_MODEL, 100, 4],
        [INT5_EMBEDDING_MODEL, 1, 4],
      ]);

      // And: a ledger row per batch on Anna, input tokens only (10 per text), at the catalogue's input price
      expect(await ledgerRows(anya.id, INT5_EMBEDDING_MODEL)).toEqual([
        batchRow(anya.id, 1000, 0.001),
        batchRow(anya.id, 10, 0.00001),
      ]);

      // And: her month rose by exactly their sum, and her spend against the Sonnet quota did not move
      expect((await monthSpend(anya)) - anyaSpendBefore).toBeCloseTo(
        0.00101,
        9,
      );

      expect(await sonnetOfAnya()).toEqual(sonnetBefore);

      // Row C - When: platform code asks vectors of 3 texts with no user
      const monthsBeforeC = [await monthSpend(anya), await monthSpend(boris)];
      const requestsBeforeC = harness.embeddings.calls.length;
      const platformVectors = await embed(null, ['a', 'bb', 'ccc']);

      // Then: vectors returned, one request, one ledger row without an owner
      expect(
        platformVectors.kind === 'vectors'
          ? [platformVectors.vectors.length, platformVectors.model]
          : platformVectors,
      ).toEqual([3, INT5_EMBEDDING_MODEL]);

      expect(requestsSince(requestsBeforeC)).toEqual([
        [INT5_EMBEDDING_MODEL, 3, 4],
      ]);

      expect(await ledgerRows(null, INT5_EMBEDDING_MODEL)).toEqual([
        batchRow(null, 30, 0.00003),
      ]);

      // And: no user's month changed - Anna's nor Boris's
      expect([await monthSpend(anya), await monthSpend(boris)]).toEqual(
        monthsBeforeC,
      );

      // Row B - When: the administrator blocks Anna, and platform code asks vectors on her behalf
      await expectBody(
        apiRequest(app, admin, 'post', `/admin/users/${anya.id}/block`),
        200,
        AdminUserSummarySchema,
      );

      const requestsBeforeB = harness.embeddings.calls.length;
      const refused = await embed(anya.id, ['INT-5 row B']);

      // Then: unavailable, `owner_disabled`; the double received no request; no new ledger row
      expect(refused).toEqual({
        kind: 'unavailable',
        reason: 'owner_disabled',
        model: null,
        message: `Owner ${anya.id} is disabled or unknown`,
      });

      expect(harness.embeddings.calls.length).toBe(requestsBeforeB);

      expect(await ledgerRows(anya.id, INT5_EMBEDDING_MODEL)).toEqual([
        batchRow(anya.id, 1000, 0.001),
        batchRow(anya.id, 10, 0.00001),
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'deleting a provider that still has catalogue models is refused, and deleting the default model clears the default',
    async () => {
      const { app } = harness;
      const providerPath = `/admin/model-providers/${DELETE_PROVIDER}`;

      const modelPath = (id: string) =>
        `/admin/models/${encodeURIComponent(id)}`;

      /** Whether each audit row of the provider is its creation and whether it is its removal. */
      const createdOrRemoved = async () =>
        (await providerAudit(DELETE_PROVIDER)).map((row) => [
          row.before === null,
          row.after === null,
        ]);

      // Given: a keyed provider with two catalogue models; model A is the default chat model, the embedding choice is the run's
      await expectBody(
        apiRequest(app, admin, 'post', '/admin/model-providers', {
          name: DELETE_PROVIDER,
          kind: 'anthropic',
          apiKey: INT6_DELETE_KEY,
        }),
        201,
        ModelProviderViewSchema,
      );

      for (const id of [DELETE_MODEL_A, DELETE_MODEL_B]) {
        await addModel(app, admin, { id, ...HAIKU_TEST_PRICES });
      }

      await expectBody(
        apiRequest(app, admin, 'put', '/admin/model-defaults', {
          chatModel: DELETE_MODEL_A,
          embeddingModel: RUN_EMBEDDING_MODEL,
        }),
        200,
        ModelDefaultsSchema,
      );

      // Row 1 - When: the administrator deletes the provider
      const refused = await expectBody(
        apiRequest(app, admin, 'delete', providerPath),
        409,
        ProviderHasModelsErrorSchema,
      );

      // Then: refused with the number of its models; the provider, its key and its models stay; no removal in the audit
      expect([refused.errorCode, refused.count]).toEqual([
        'MODEL_PROVIDER_HAS_MODELS',
        2,
      ]);

      const kept = await providerView(DELETE_PROVIDER);

      expect([kept.apiKeySet, kept.apiKeyLast4, kept.catalogModels]).toEqual([
        true,
        'L1m2',
        2,
      ]);

      const catalogueIds = async () =>
        (
          await expectBody(
            apiRequest(app, admin, 'get', '/admin/models'),
            200,
            z.array(CatalogModelSchema),
          )
        )
          .map((entry) => entry.id)
          .filter((id) => id.startsWith(`${DELETE_PROVIDER}/`));

      expect(await catalogueIds()).toEqual([DELETE_MODEL_A, DELETE_MODEL_B]);
      expect(await createdOrRemoved()).toEqual([[true, false]]);

      // Row 2 - When: the administrator deletes model A, the default chat model
      const deletedA = await apiRequest(
        app,
        admin,
        'delete',
        modelPath(DELETE_MODEL_A),
      );

      expect(deletedA.status).toBe(204);
      // Then: the chat choice is cleared in the same step, the embedding choice untouched
      const defaults = await modelDefaults();

      expect([defaults.chatModel, defaults.embeddingModel]).toEqual([
        null,
        RUN_EMBEDDING_MODEL,
      ]);

      // And: the user's next conversation start is refused for want of a default chat model (the `chat` record is on the default)
      const userApi = chatApi(app, user);
      const { id: thread } = await userApi.createThread();

      const refusedStart = await expectBody(
        userApi.raw('post', `/threads/${thread}/messages`, {
          text: 'INT-6 row 2: the first message after the default model went',
          sendKey: randomUUID(),
        }),
        409,
        StartRefusedErrorSchema,
      );

      expect([refusedStart.reason, refusedStart.model]).toEqual([
        'model_not_configured',
        null,
      ]);

      // Row 3 - When: the last model goes, then the provider
      const deletedB = await apiRequest(
        app,
        admin,
        'delete',
        modelPath(DELETE_MODEL_B),
      );

      expect(deletedB.status).toBe(204);
      expect((await providerView(DELETE_PROVIDER)).catalogModels).toBe(0);

      const deletedProvider = await apiRequest(
        app,
        admin,
        'delete',
        providerPath,
      );

      // Then: 204, gone from the list, a second delete is 404, and the audit holds its creation and its removal
      expect(deletedProvider.status).toBe(204);
      expect((await providerNames()).includes(DELETE_PROVIDER)).toBe(false);

      expect(
        (await expectError(apiRequest(app, admin, 'delete', providerPath), 404))
          .errorCode,
      ).toBe('MODEL_PROVIDER_NOT_FOUND');

      expect(await createdOrRemoved()).toEqual([
        [true, false],
        [false, true],
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a record with a null model starts on the current default model and a run already started keeps the model it began with',
    async () => {
      const { app } = harness;

      // Given: Haiku and Sonnet of the run in the catalogue, Vera allowed both, Haiku the default chat model
      for (const id of [INT7_HAIKU, INT7_SONNET]) {
        await addModel(app, admin, { id, ...HAIKU_TEST_PRICES });
      }

      const vera = await userAllowed('mp-int7', [INT7_HAIKU, INT7_SONNET]);
      const veraApi = chatApi(app, vera);
      await putDefaults({ chatModel: INT7_HAIKU });

      // And: Vera's deep agent record with no model of its own (like a built-in record), and her agent record with Haiku chosen
      const deepAgent = await createRecord(
        app,
        vera,
        nullModelDeepAgent(recordName('INT-7 deep agent')),
      );

      if (deepAgent.kind !== 'deep_agent') {
        throw new Error('INT-7: the deep agent record is not a deep agent');
      }

      const subagentName = deepAgent.content.subagents[0]?.name ?? '';

      const ownModel = await createRecord(
        app,
        vera,
        agentBody(recordName('INT-7 own model'), { model: INT7_HAIKU }),
      );

      /** Every script answers its calls past the listed ones, so no step fails on an unscripted report. */
      const answered = { thereafter: { text: 'INT-7: accepted' } };

      const startDeepAgent = (question: string): ScriptedToolCall => ({
        tool: 'start_deep_agent',
        args: {
          deepAgent: deepAgent.name,
          question,
          boundaries: '',
          result: '',
        },
      });

      /** The deep agent's task: the brief as `start_deep_agent` writes it. */
      const briefTask = (question: string) =>
        JSON.stringify({ question, boundaries: '', result: '' });

      /** Vera's first message in a new conversation; she approves the brief its chat asks for. */
      const runDeepAgent = async (text: string) => {
        const { id } = await veraApi.createThread();
        await veraApi.send(id, text);

        const isOpenBrief = (decision: { kind: string; status: string }) =>
          decision.kind === AGENTS_BRIEF_CONFIRMATION &&
          decision.status === 'open';

        const view = await waitFor(
          () => veraApi.history(id),
          (current) => current.decisions.some(isOpenBrief),
          `the brief of "${text}"`,
        );

        const brief = view.decisions.find(isOpenBrief);
        if (brief === undefined) {
          throw new Error(`INT-7: no brief for "${text}"`);
        }

        await veraApi.decide(brief.decisionId, { approve: true });
      };

      // Row 1 - When: Vera's chat (the built-in `chat` record on `null`) starts her deep agent; its first call is held
      const firstText =
        'INT-7 row 1: Vera starts a deep agent without a model of its own';

      const firstQuestion = 'INT-7 row 1: the question of the first run';
      const subagentTask = 'INT-7 row 2: the subagent task after the change';
      const latch = createLatch();

      const firstChat = harness.model.script(
        { task: firstText },
        [{ calls: [startDeepAgent(firstQuestion)] }],
        answered,
      );

      const firstDeepAgent = harness.model.script(
        { task: briefTask(firstQuestion) },
        [
          {
            calls: [
              {
                tool: 'task',
                args: { subagentType: subagentName, description: subagentTask },
              },
            ],
            latch,
          },
        ],
        answered,
      );

      // The subagent's one `task` entry: the question of the brief as its labelled line, then the assignment
      const subagent = harness.model.script(
        { task: `Question: ${firstQuestion}\n\n${subagentTask}` },
        [],
        answered,
      );

      try {
        await runDeepAgent(firstText);
        await latch.reached(1);

        // Then: the chat and the deep agent called Haiku, the default at their start
        expect([
          firstChat.calls[0]?.model,
          firstDeepAgent.calls[0]?.model,
        ]).toEqual([INT7_HAIKU, INT7_HAIKU]);

        // Row 2 - When: the administrator sets Sonnet as the default while the run is held
        await putDefaults({ chatModel: INT7_SONNET });
      } finally {
        latch.open();
      }

      // Then: the deep agent's next call and the subagent it starts after the change still call Haiku (the snapshot)
      await subagent.called(1);
      await firstDeepAgent.called(2);

      expect([
        firstDeepAgent.calls[1]?.model,
        subagent.calls[0]?.model,
      ]).toEqual([INT7_HAIKU, INT7_HAIKU]);

      // When: a second run of the same records starts after the change
      const secondText = 'INT-7 row 2: the second run after the change';
      const secondQuestion = 'INT-7 row 2: the question of the second run';

      const secondChat = harness.model.script(
        { task: secondText },
        [{ calls: [startDeepAgent(secondQuestion)] }],
        answered,
      );

      const secondDeepAgent = harness.model.script(
        { task: briefTask(secondQuestion) },
        [],
        answered,
      );

      await runDeepAgent(secondText);
      await secondDeepAgent.called(1);

      // Then: its chat and its deep agent call Sonnet
      expect([
        secondChat.calls[0]?.model,
        secondDeepAgent.calls[0]?.model,
      ]).toEqual([INT7_SONNET, INT7_SONNET]);

      // Row 3 - When: after the change Vera opens the editor of a new record (it takes the model of `choices`, as the web
      // does) and saves it with no model of her own choosing
      const choices = await expectBody(
        apiRequest(app, vera, 'get', '/library/choices'),
        200,
        LibraryChoicesSchema,
      );

      const created = await createRecord(
        app,
        vera,
        agentBody(recordName('INT-7 row 3'), { model: choices.defaultModel }),
      );

      // Then: the editor offered Sonnet, the new record holds Sonnet, and the record with its own Haiku is untouched
      const modelOf = (record: RecordDetail) =>
        record.kind === 'agent' ? record.content.model : undefined;

      expect([
        choices.defaultModel,
        modelOf(await getRecord(app, vera, created.id)),
        modelOf(await getRecord(app, vera, ownModel.id)),
      ]).toEqual([INT7_SONNET, INT7_SONNET, INT7_HAIKU]);
    },
    TEST_TIMEOUT_MS,
  );
});
