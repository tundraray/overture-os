import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { TextDelta } from '@overture-os/agents';
import {
  LOAD_TOOLS_TOOL,
  registerServer,
  removeServer,
} from '@overture-os/agents/testing';
import type { ModelPrice, ModelProviderKind } from '@overture-os/contracts';
import { runtimeModelCalls } from '@overture-os/db';
import { newUser, waitFor, type Database } from '@overture-os/db/testing';
import { FIXTURE_SHARED_TOKEN, fixtureCallsOf } from '@overture-os/mcp-fixture';
import { monthOf } from '@overture-os/runtime';

import {
  createAgentsHarness,
  historyLines,
  historyOf,
  setRootRecord,
  testRecord,
  waitForTaskStatus,
  type AgentsHarness,
} from './support/agentsHarness';
import {
  FAKE_USAGE,
  headersOf,
  readBody,
  startFakeProvider,
  type FakeProvider,
  type FakeProviderRequest,
} from './support/fake-provider';
import { runName } from './support/mcp-servers';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** The three kinds, in the order the tests take them. */
const KINDS: readonly ModelProviderKind[] = [
  'anthropic',
  'gemini',
  'openai_compatible',
];

/** One provider of the test per kind: its run name (never a real `anthropic` row), model, key and wire facts. */
interface KindRow {
  readonly provider: string;
  readonly model: string;
  /** An obviously fake key of at least 8 characters. */
  readonly key: string;
  /** The key header's value as the kind sends it. */
  readonly sentKey: (key: string) => string;
  /** Path and query of a model turn on the fake. */
  readonly turnPath: string;
}

const ROWS: Readonly<Record<ModelProviderKind, KindRow>> = {
  anthropic: {
    provider: runName('mp-a'),
    model: `${runName('mp-a')}/claude-fake`,
    key: 'mp-fake-anthropic-key-1',
    sentKey: (key) => key,
    turnPath: '/v1/messages',
  },
  gemini: {
    provider: runName('mp-g'),
    model: `${runName('mp-g')}/gemini-fake`,
    key: 'mp-fake-gemini-key-1',
    sentKey: (key) => key,
    turnPath: '/v1beta/models/gemini-fake:streamGenerateContent?alt=sse',
  },
  openai_compatible: {
    provider: runName('mp-l'),
    model: `${runName('mp-l')}/local-fake`,
    key: 'mp-fake-local-key-1',
    sentKey: (key) => `Bearer ${key}`,
    turnPath: '/v1/chat/completions',
  },
};

/** The key stored on the first provider between two calls. */
const REPLACED_KEY = 'mp-fake-anthropic-key-2';

/** The catalogue price of every model of the test: input 1, cache read 0.125, output 5 USD per million tokens. */
const MODEL_PRICE: ModelPrice = {
  prices: {
    inputUsdPerMTok: 1,
    outputUsdPerMTok: 5,
    cacheWriteUsdPerMTok: 1.25,
    cacheReadUsdPerMTok: 0.125,
  },
  longContext: null,
};

/** One answered call at {@link MODEL_PRICE}: 2 000 x 1 + 8 000 x 0.125 + 20 x 5 = 3 100 micro-USD. */
const ANSWERED_CALL_COST_USD = 0.0031;

/** The MCP server of the test: the fixture's `logs` behind the schema proxy. */
const SCHEMA_SERVER = runName('mp-schema');
/** `get_trace` of {@link SCHEMA_SERVER} as the model names it, and its arguments. */
const GET_TRACE = `mcp__${SCHEMA_SERVER}__get_trace`;
const TRACE = { traceId: 'c'.repeat(32) };

/**
 * The schema the proxy lists for `get_trace`: every keyword Gemini rejects. The fixture's own schemas
 * carry `$schema` and `additionalProperties` but no `$ref`, `$defs` or `const`.
 */
const SCHEMA_WITH_REJECTED_KEYWORDS = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  $defs: { traceId: { type: 'string', pattern: '^[0-9a-f]{32}$' } },
  properties: {
    traceId: { $ref: '#/$defs/traceId' },
    view: { type: 'string', const: 'records' },
  },
  required: ['traceId'],
};

const GEMINI_REJECTED_KEYWORDS = [
  '$schema',
  'additionalProperties',
  '$ref',
  '$defs',
  'const',
];

const ToolsListAnswerSchema = z.looseObject({
  result: z.looseObject({
    tools: z.array(z.looseObject({ name: z.string() })),
  }),
});

/** A `tools/list` answer with `get_trace` listed under {@link SCHEMA_WITH_REJECTED_KEYWORDS}; any other text unchanged. */
function withRejectedKeywords(text: string): string {
  if (!text.startsWith('{')) return text;

  const answer = ToolsListAnswerSchema.safeParse(JSON.parse(text));
  if (!answer.success) return text;

  const tools = answer.data.result.tools.map((tool) =>
    tool.name === 'get_trace'
      ? { ...tool, inputSchema: SCHEMA_WITH_REJECTED_KEYWORDS }
      : tool,
  );

  return JSON.stringify({
    ...answer.data,
    result: { ...answer.data.result, tools },
  });
}

/** Headers a proxy does not pass on: the connection's own and those of a body it may rewrite. */
const HOP_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'content-encoding',
  'transfer-encoding',
]);

interface SchemaProxy {
  /** The MCP address to register: the proxy's origin with the fixture's path. */
  readonly url: string;
  close(): Promise<void>;
}

/**
 * The fixture's MCP server behind a proxy that rewrites only the `tools/list` answer: every request and every other
 * answer passes unchanged, so the tool calls reach the fixture. The fixture answers JSON, never a held stream.
 */
async function startSchemaProxy(target: string): Promise<SchemaProxy> {
  const targetUrl = new URL(target);

  const server = createServer((request, response) => {
    (async () => {
      const body = await readBody(request);

      const headers = Object.entries(headersOf(request)).filter(
        ([name]) => !HOP_HEADERS.has(name),
      );

      const answer = await fetch(
        new URL(request.url ?? '/', targetUrl.origin),
        {
          method: request.method ?? 'GET',
          headers,
          ...(body === '' ? {} : { body }),
        },
      );

      const text = await answer.text();

      for (const [name, value] of answer.headers) {
        if (!HOP_HEADERS.has(name)) response.setHeader(name, value);
      }

      response.writeHead(answer.status);
      response.end(withRejectedKeywords(text));
    })().catch((error: unknown) => {
      response.destroy(
        error instanceof Error ? error : new Error(String(error)),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}${targetUrl.pathname}`,
    close() {
      server.closeAllConnections();
      return new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

/** Every key anywhere in a JSON value. */
function keysIn(value: unknown): Set<string> {
  const keys = new Set<string>();

  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
    } else if (typeof node === 'object' && node !== null) {
      for (const [key, child] of Object.entries(node)) {
        keys.add(key);
        visit(child);
      }
    }
  };

  visit(value);
  return keys;
}

const GeminiRequestSchema = z.looseObject({
  tools: z.array(
    z.looseObject({
      functionDeclarations: z.array(
        z.looseObject({ name: z.string(), parametersJsonSchema: z.unknown() }),
      ),
    }),
  ),
});

/** The token ledger rows of an owner, as the money assertions read them. */
function ledgerOf(db: Database, ownerId: string) {
  return db
    .select({
      callId: runtimeModelCalls.callId,
      model: runtimeModelCalls.model,
      inputTokens: runtimeModelCalls.inputTokens,
      outputTokens: runtimeModelCalls.outputTokens,
      cacheReadTokens: runtimeModelCalls.cacheReadTokens,
      cacheWriteTokens: runtimeModelCalls.cacheWriteTokens,
      costUsd: runtimeModelCalls.costUsd,
    })
    .from(runtimeModelCalls)
    .where(eq(runtimeModelCalls.ownerId, ownerId));
}

/** The ledger row of one answered call of `model`: the fake's usage at the catalogue price. */
function answeredCallRow(model: string) {
  return {
    callId: expect.any(String),
    model,
    inputTokens: FAKE_USAGE.inputTokens,
    outputTokens: FAKE_USAGE.outputTokens,
    cacheReadTokens: FAKE_USAGE.cacheReadTokens,
    cacheWriteTokens: 0,
    costUsd: ANSWERED_CALL_COST_USD,
  };
}

/** The agent every row runs: the same prompt, the schema server, and the row's model. */
function readerRecord(kind: ModelProviderKind) {
  return testRecord('mp-reader', {
    servers: [SCHEMA_SERVER],
    model: ROWS[kind].model,
  });
}

/** A value per kind. */
function byKind<T>(
  value: (kind: ModelProviderKind) => T,
): Record<ModelProviderKind, T> {
  return {
    anthropic: value('anthropic'),
    gemini: value('gemini'),
    openai_compatible: value('openai_compatible'),
  };
}

type FakeProviders = Readonly<Record<ModelProviderKind, FakeProvider>>;
type SentRequests = Readonly<
  Record<ModelProviderKind, readonly FakeProviderRequest[]>
>;

/** Reads, when called, the requests each fake got from now on. */
function requestsFromNow(fakes: FakeProviders): () => SentRequests {
  const start = byKind((kind) => fakes[kind].requests.length);
  return () => byKind((kind) => fakes[kind].requests.slice(start[kind]));
}

/** Whether the key shows anywhere in the request but its key header: the address, another header, the body. */
function keyOutsideItsHeader(
  request: FakeProviderRequest,
  keyHeader: string,
  key: string,
): boolean {
  const otherHeaders = Object.entries(request.headers).flatMap(
    ([name, value]) => (name === keyHeader ? [] : [value]),
  );

  return [request.url, request.bodyText, ...otherHeaders].some((text) =>
    text.includes(key),
  );
}

describe('model providers: agents integration (real Postgres, provider faked on the wire)', () => {
  /** Run in reverse order by `afterAll`, each also when the one before fails. */
  const cleanups: (() => Promise<void>)[] = [];
  /** Every text part of every agent's answer, in arrival order. */
  const textDeltas: TextDelta[] = [];

  let suite:
    | { readonly harness: AgentsHarness; readonly fakes: FakeProviders }
    | undefined;

  function opened(): {
    readonly harness: AgentsHarness;
    readonly fakes: FakeProviders;
  } {
    if (suite === undefined) throw new Error('The INT-1 harness did not start');

    return suite;
  }

  function textPartsOf(agentId: string): string[] {
    return textDeltas
      .filter((delta) => delta.agentId === agentId && delta.kind === 'text')
      .map((delta) => delta.text);
  }

  beforeAll(async () => {
    const anthropic = await startFakeProvider('anthropic');
    cleanups.push(() => anthropic.close());
    const gemini = await startFakeProvider('gemini');
    cleanups.push(() => gemini.close());
    const openAICompatible = await startFakeProvider('openai_compatible');
    cleanups.push(() => openAICompatible.close());

    const fakes: FakeProviders = {
      anthropic,
      gemini,
      openai_compatible: openAICompatible,
    };

    const harness = await createAgentsHarness({
      turnClient: 'real',
      access: { '*': [SCHEMA_SERVER] },
      mcpServers: [],
      prices: Object.fromEntries(
        KINDS.map((kind) => [ROWS[kind].model, MODEL_PRICE]),
      ),
      onTextDelta: (delta) => textDeltas.push(delta),
    });

    cleanups.push(() => harness.close());

    const proxy = await startSchemaProxy(
      harness.fixtureProcess.sharedUrl('logs'),
    );

    cleanups.push(() => proxy.close());

    await registerServer(harness.agents, {
      name: SCHEMA_SERVER,
      url: proxy.url,
      mode: 'shared',
      sharedToken: FIXTURE_SHARED_TOKEN,
    });

    cleanups.push(() => removeServer(harness.agents, SCHEMA_SERVER));

    // Providers named for the run, each at its fake's address: never a real `anthropic` row.
    for (const kind of KINDS) {
      const row = ROWS[kind];

      await harness.agents.providers.create({
        name: row.provider,
        kind,
        baseUrl: fakes[kind].baseUrl,
        apiKey: row.key,
      });

      cleanups.push(async () => {
        await harness.agents.providers.remove(row.provider);
      });
    }

    suite = { harness, fakes };
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    const failures: unknown[] = [];

    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup();
      } catch (error) {
        failures.push(error);
      }
    }

    if (failures.length > 0) {
      throw new AggregateError(failures, 'INT-1 cleanup failed');
    }
  }, TEST_TIMEOUT_MS);

  /**
   * Runs the reader on `kind`'s provider: the fake streams a text in two parts with a `load_tools` call of `get_trace`
   * (its schema is in the request from the next step on), then a text in two parts with the `get_trace` call, then,
   * after the tool result, a closing text in two parts. Asserts what the three kinds share — the stream, the tool call
   * returning to the agent, one ledger row per call at the catalogue price, every request on this kind's fake only with
   * the stored key in its header and nowhere else, no key in the log — and returns this kind's requests.
   */
  async function readTraceOn(
    kind: ModelProviderKind,
  ): Promise<readonly FakeProviderRequest[]> {
    const { harness, fakes } = opened();
    const row = ROWS[kind];
    const fake = fakes[kind];
    const ownerId = await newUser();
    const sent = requestsFromNow(fakes);

    const traceCallsBefore = fixtureCallsOf(harness.fixture.callLog, {
      tool: 'get_trace',
      args: TRACE,
    }).length;

    fake.reply({
      kind: 'answer',
      text: ['Loading ', 'the tool'],
      toolCall: { name: LOAD_TOOLS_TOOL, args: { names: [GET_TRACE] } },
    });

    fake.reply({
      kind: 'answer',
      text: ['Reading ', 'the trace'],
      toolCall: { name: GET_TRACE, args: TRACE },
    });

    fake.reply({ kind: 'answer', text: ['The trace ', 'is read'] });
    await setRootRecord(harness.library, readerRecord(kind));

    const { agentId } = await harness.sessions.start({
      ownerId,
      prompt: 'Read the trace',
      description: 'reader',
    });

    await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

    // The answer reached the hook in the parts the provider streamed
    expect(textPartsOf(agentId)).toEqual([
      'Loading ',
      'the tool',
      'Reading ',
      'the trace',
      'The trace ',
      'is read',
    ]);

    // The tool call went to the server and its result back to the agent
    expect(historyLines(await historyOf(harness, agentId, ownerId))).toEqual([
      'task: Read the trace',
      'model_answer: Loading the tool [load_tools]',
      'tool_result: load_tools success',
      `model_answer: Reading the trace [${SCHEMA_SERVER}/get_trace]`,
      'tool_result: get_trace success',
      'model_answer: The trace is read []',
    ]);

    expect(
      fixtureCallsOf(harness.fixture.callLog, {
        tool: 'get_trace',
        args: TRACE,
      }),
    ).toHaveLength(traceCallsBefore + 1);

    // One ledger row per call on the model's id: 10 000 input of which 8 000 cache read, none charged twice
    expect(await ledgerOf(harness.db, ownerId)).toEqual([
      answeredCallRow(row.model),
      answeredCallRow(row.model),
      answeredCallRow(row.model),
    ]);

    // The three requests went to this kind's fake, at the turn path, with the stored key; no other fake got one
    const requests = sent();
    const turn = `${row.turnPath} ${row.sentKey(row.key)}`;

    expect(
      byKind((other) =>
        requests[other].map((request) => `${request.url} ${request.key}`),
      ),
    ).toEqual(byKind((other) => (other === kind ? [turn, turn, turn] : [])));

    expect(
      requests[kind].filter((request) =>
        keyOutsideItsHeader(request, fake.keyHeader, row.key),
      ),
    ).toEqual([]);

    expect(JSON.stringify(harness.logs)).not.toContain(row.key);
    return requests[kind];
  }

  it.each<[ModelProviderKind, object]>([
    [
      'anthropic',
      {
        model: 'claude-fake',
        system: expect.arrayContaining([
          expect.objectContaining({ cache_control: { type: 'ephemeral' } }),
        ]) as unknown,
      },
    ],
    ['openai_compatible', { model: 'local-fake' }],
  ])(
    '%s: the reader streams, calls its tool and costs the cache split, every request goes with the stored key to the stored address only, in the form of its kind',
    async (kind, body) => {
      const [first] = await readTraceOn(kind);

      expect(first?.body).toMatchObject(body);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'on a `gemini` provider the reader streams, calls its tool and costs the cache split; the tool schemas carry none of the keywords Gemini rejects, `const` goes as `enum`, and no cache mark',
    async () => {
      const [first, afterLoad] = await readTraceOn('gemini');

      const { tools } = GeminiRequestSchema.parse(afterLoad?.body);

      expect(
        GEMINI_REJECTED_KEYWORDS.filter((keyword) =>
          keysIn(tools).has(keyword),
        ),
      ).toEqual([]);

      const getTrace = tools
        .flatMap((tool) => tool.functionDeclarations)
        .find((declaration) => declaration.name === GET_TRACE);

      expect(getTrace?.parametersJsonSchema).toMatchObject({
        properties: { view: { enum: ['records'] } },
      });

      expect(
        ['cache_control', 'cachedContent'].filter((keyword) =>
          keysIn(first?.body).has(keyword),
        ),
      ).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a key the administrator replaces between two calls of the same agent goes with the next call, without a restart',
    async () => {
      const { harness, fakes } = opened();
      const row = ROWS.anthropic;
      const ownerId = await newUser();
      const sent = requestsFromNow(fakes);
      fakes.anthropic.reply({ kind: 'answer', text: ['First answer'] });
      fakes.anthropic.reply({ kind: 'answer', text: ['Second answer'] });
      await setRootRecord(harness.library, readerRecord('anthropic'));

      try {
        const { agentId } = await harness.sessions.start({
          ownerId,
          prompt: 'First question',
          description: 'reader',
        });

        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

        // When: the administrator stores a new key, and the same agent gets its next message
        await harness.agents.providers.update(row.provider, {
          apiKey: REPLACED_KEY,
        });

        await harness.sessions.send({
          agentId,
          ownerId,
          text: 'Second question',
        });

        const lines = await waitFor(
          async () => historyLines(await historyOf(harness, agentId, ownerId)),
          (history) => history.length === 4,
          'the answer to the second question',
        );

        // Then: both calls answered, the first with the first key, the second with the new one, on one instance
        expect(lines).toEqual([
          'task: First question',
          'model_answer: First answer []',
          'user_message: Second question',
          'model_answer: Second answer []',
        ]);

        expect(sent().anthropic.map((request) => request.key)).toEqual([
          row.key,
          REPLACED_KEY,
        ]);

        expect(JSON.stringify(harness.logs)).not.toContain(REPLACED_KEY);
      } finally {
        await harness.agents.providers.update(row.provider, {
          apiKey: row.key,
        });
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a stop while a `gemini` provider holds the stream aborts the request, the agent ends stopped, and the cut attempt is one estimated ledger row',
    async () => {
      const { harness, fakes } = opened();
      const kind = 'gemini';
      const row = ROWS[kind];
      const ownerId = await newUser();
      const sent = requestsFromNow(fakes);
      fakes[kind].reply({ kind: 'hold', text: 'Partial ' });
      await setRootRecord(harness.library, readerRecord(kind));

      const { agentId } = await harness.sessions.start({
        ownerId,
        prompt: 'Answer slowly',
        description: 'reader',
      });

      await waitFor(
        () => textPartsOf(agentId),
        (parts) => parts.length === 1,
        'the first part of the held stream',
      );

      // When: the user stops the run
      expect(await harness.sessions.stop({ agentId, ownerId })).toEqual([
        agentId,
      ]);

      // Then: the provider saw its one request aborted, and the agent ends stopped
      await waitFor(
        () => sent()[kind],
        (requests) => requests.length === 1 && requests[0]?.aborted,
        'the held request to be aborted',
      );

      expect((await harness.sessions.get(agentId, ownerId)).status).toBe(
        'stopped',
      );

      expect(historyLines(await historyOf(harness, agentId, ownerId))).toEqual([
        'task: Answer slowly',
        'model_answer: Partial  []',
        'event: stopped',
      ]);

      // Then: the cut attempt is one row, estimated as today (the streamed 8 bytes are 2 output tokens, none from the
      // cache); the model client logs it right after writing it, and this kind's model has no other cut attempt in the file
      const [logged, ...moreLogged] = await waitFor(
        () =>
          harness.logs.filter(
            (record) =>
              record.message ===
                'unfinished model request recorded with estimated usage' &&
              record.fields.model === row.model,
          ),
        (records) => records.length > 0,
        'the estimated ledger row of the cut attempt',
      );

      expect(moreLogged).toEqual([]);
      expect(logged?.fields).toMatchObject({ estimated: true, aborted: true });

      expect(await ledgerOf(harness.db, ownerId)).toEqual([
        {
          callId: logged?.fields.callId,
          model: row.model,
          inputTokens: expect.any(Number),
          outputTokens: 2,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: expect.any(Number),
        },
      ]);

      // Then: no retry and no second row after the stop; no other fake got a request
      expect(byKind((other) => sent()[other].length)).toEqual(
        byKind((other) => (other === kind ? 1 : 0)),
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a call that only reasons up to the output limit fails, and its reported usage is one ledger row at the catalogue price in the month spend',
    async () => {
      const { harness, fakes } = opened();
      const row = ROWS.anthropic;
      const ownerId = await newUser();
      const sent = requestsFromNow(fakes);

      fakes.anthropic.reply({
        kind: 'reasoning_cut',
        reasoning: ['Let me ', 'think'],
      });

      await setRootRecord(harness.library, readerRecord('anthropic'));

      const { agentId } = await harness.sessions.start({
        ownerId,
        prompt: 'Think it over',
        description: 'reader',
      });

      await waitForTaskStatus(harness, agentId, ownerId, 'failed');

      // Then: one request, no retry; the call's row carries the reported usage, not an estimate
      expect(sent().anthropic).toHaveLength(1);

      const [logged, ...moreLogged] = harness.logs.filter(
        (record) =>
          record.message ===
            'failed model request recorded with reported usage' &&
          record.fields.model === row.model,
      );

      expect(moreLogged).toEqual([]);
      expect(logged?.fields).toMatchObject({ estimated: false });

      expect(await ledgerOf(harness.db, ownerId)).toEqual([
        { ...answeredCallRow(row.model), callId: logged?.fields.callId },
      ]);

      // Then: the user's month spend includes it
      expect(
        await harness.runtime.ledger.monthSpend(ownerId, monthOf(new Date())),
      ).toEqual({ costUsd: ANSWERED_CALL_COST_USD, calls: 1 });
    },
    TEST_TIMEOUT_MS,
  );
});
