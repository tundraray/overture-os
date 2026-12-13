import type {
  ModelProviderCheck,
  ModelProviderKind,
} from '@overture-os/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type EmbeddingInputType,
  type ProviderOptions,
  providerAdapter,
} from './adapters';
import {
  checkProvider,
  loadProviderModels,
  type ProviderConnection,
  type ProviderModelView,
} from './provider-registry';
import { PROVIDER_KINDS } from './provider-kinds';

// design-core.md KD-3, FR-15 / AC-15.1, DC-12: one row per kind — the
// default address the requests go to, the AI SDK provider of the model (a `google` one is what makes Mastra
// clean Gemini's tool schemas), the cache mark only on Anthropic, the embedding options per `inputType` (Gemini
// also asks for the catalogue's dimensions — its default 3072 would not match), the «tools not accepted» marker
// on a recorded error body of the kind, and the check: 200 / 401 / silence → `works` / `key_rejected` /
// `unreachable`. The network is the only stub; the adapters are real.
const KEY = 'fake-key-0000';
const DIMENSIONS = 768;
const SHORT_TIMEOUT_MS = 20;

interface KindRow {
  readonly kind: ModelProviderKind;
  readonly checkUrl: string;
  readonly keyHeader: Readonly<Record<string, string>>;
  readonly modelProvider: string;
  readonly cacheMark: ProviderOptions | null;
  readonly embeddingOptions: Readonly<
    Record<EmbeddingInputType, ProviderOptions | undefined>
  > | null;
  readonly toolsBody: string;
  readonly otherBody: string;
}

const ROWS: readonly KindRow[] = [
  {
    kind: 'anthropic',
    checkUrl: 'https://api.anthropic.com/v1/models',
    keyHeader: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    modelProvider: 'anthropic.messages',
    cacheMark: { anthropic: { cacheControl: { type: 'ephemeral' } } },
    embeddingOptions: null,
    toolsBody:
      '{"type":"error","error":{"type":"invalid_request_error","message":"tools.0.custom.input_schema: JSON schema is invalid"}}',
    otherBody:
      '{"type":"error","error":{"type":"invalid_request_error","message":"max_tokens: Field required"}}',
  },
  {
    kind: 'gemini',
    checkUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
    keyHeader: { 'x-goog-api-key': KEY },
    modelProvider: 'google.generative-ai',
    cacheMark: null,
    embeddingOptions: {
      document: {
        google: {
          taskType: 'RETRIEVAL_DOCUMENT',
          outputDimensionality: DIMENSIONS,
        },
      },
      query: {
        google: {
          taskType: 'RETRIEVAL_QUERY',
          outputDimensionality: DIMENSIONS,
        },
      },
    },
    toolsBody:
      '{"error":{"code":400,"message":"Invalid JSON payload received. Unknown name \\"additionalProperties\\" at \'tools[0].function_declarations[0].parameters\': Cannot find field.","status":"INVALID_ARGUMENT"}}',
    otherBody:
      '{"error":{"code":400,"message":"Request contains an invalid argument.","status":"INVALID_ARGUMENT"}}',
  },
  {
    kind: 'openai_compatible',
    checkUrl: 'https://api.openai.com/v1/models',
    keyHeader: { authorization: `Bearer ${KEY}` },
    modelProvider: 'local.chat',
    cacheMark: null,
    embeddingOptions: { document: undefined, query: undefined },
    toolsBody:
      '{"error":{"message":"Invalid schema for function \'search\'.","type":"invalid_request_error","param":"tools[0].function.parameters","code":"invalid_function_parameters"}}',
    otherBody:
      '{"error":{"message":"Invalid value for \'temperature\'.","type":"invalid_request_error","param":"temperature","code":null}}',
  },
];

/** The network as the registry calls it: the global `fetch`, stubbed per test. */
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const realTimeout = AbortSignal.timeout.bind(AbortSignal);

/** The provider the next requests reach, and the registry's timeout cut to `timeoutMs` when given. */
function network(fetch: Fetch, timeoutMs?: number): void {
  vi.stubGlobal('fetch', fetch);
  if (timeoutMs !== undefined)
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() =>
      realTimeout(timeoutMs),
    );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface SentRequest {
  readonly url: string;
  readonly headers: unknown;
}

/** A provider that answers every request with `status` and `body`, recording what it was sent. */
function answering(status: number, body: string, sent: SentRequest[]): Fetch {
  return async (url, init) => {
    sent.push({ url, headers: init.headers });
    return new Response(body, { status });
  };
}

/** A provider that never answers: the request ends only by its own timeout. */
const silent: Fetch = (_url, init) =>
  new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  });

describe('provider adapters', () => {
  it.each(ROWS)('$kind', async (row) => {
    const adapter = providerAdapter(row.kind);
    const connection: ProviderConnection = {
      name: 'local',
      kind: row.kind,
      baseUrl: PROVIDER_KINDS[row.kind].defaultBaseUrl,
      apiKey: KEY,
      enabled: true,
    };

    expect(adapter.languageModel(connection, 'some-model').provider).toBe(
      row.modelProvider,
    );
    expect(adapter.cacheMark).toEqual(row.cacheMark);
    expect(
      adapter.embeddings === null
        ? null
        : {
            document: adapter.embeddings.providerOptions(
              'document',
              DIMENSIONS,
            ),
            query: adapter.embeddings.providerOptions('query', DIMENSIONS),
          },
    ).toEqual(row.embeddingOptions);

    expect(adapter.toolsRejected(400, row.toolsBody)).toBe(true);
    expect(adapter.toolsRejected(422, row.toolsBody)).toBe(true);
    expect(adapter.toolsRejected(500, row.toolsBody)).toBe(false);
    expect(adapter.toolsRejected(400, row.otherBody)).toBe(false);
    expect(adapter.toolsRejected(400, 'Bad Request')).toBe(false);

    const sent: SentRequest[] = [];
    const works: ModelProviderCheck = { result: 'works', message: null };
    network(answering(200, '{"data":[]}', sent));
    await expect(checkProvider(connection)).resolves.toEqual(works);
    expect(sent).toEqual([{ url: row.checkUrl, headers: row.keyHeader }]);

    const keyRejected: ModelProviderCheck = {
      result: 'key_rejected',
      message: '401 invalid key',
    };
    network(answering(401, 'invalid key', []));
    await expect(checkProvider(connection)).resolves.toEqual(keyRejected);

    network(silent, SHORT_TIMEOUT_MS);
    const unanswered = await checkProvider(connection);
    expect(unanswered.result).toBe('unreachable');
    expect(unanswered.message).not.toBeNull();
  });
});

/** A connection of the kind on its default address, named `local`. */
function connectionOf(kind: ModelProviderKind): ProviderConnection {
  return {
    name: 'local',
    kind,
    baseUrl: PROVIDER_KINDS[kind].defaultBaseUrl,
    apiKey: KEY,
    enabled: true,
  };
}

/** A provider that answers each known address with its page and 404 any other, recording the addresses asked. */
function paged(
  pages: Readonly<Record<string, unknown>>,
  sent: string[],
): Fetch {
  return async (url) => {
    sent.push(url);
    const page = pages[url];
    return page === undefined
      ? new Response('no such page', { status: 404 })
      : new Response(JSON.stringify(page), { status: 200 });
  };
}

/** A model the provider reported nothing about but its id. */
function unreported(
  id: string,
): Extract<ProviderModelView, { purpose: 'chat' }> {
  return {
    id,
    purpose: 'chat',
    name: null,
    contextWindowTokens: null,
    maxOutputTokens: null,
    reasoningLevels: [],
    toolCalling: true,
    vision: false,
    pdfInput: false,
    description: null,
    prices: {
      inputUsdPerMTok: null,
      outputUsdPerMTok: null,
      cacheWriteUsdPerMTok: null,
      cacheReadUsdPerMTok: null,
    },
  };
}

const LONG_NAME = 'N'.repeat(100);
const LONG_DESCRIPTION = 'D'.repeat(600);

interface ListRow {
  readonly kind: ModelProviderKind;
  readonly url: string;
  readonly page: unknown;
  readonly models: readonly ProviderModelView[];
}

// model-catalogue KD-2, AC-01.3, AC-01.4, DD «Как адаптер читает список каждого вида»: one sample page per kind —
// each field from its own place, `null` and the default marks for what is not reported, Gemini's `embedContent`
// model is an embedding model with no chat fields, an unknown level is dropped, a negative price is `null`, a price
// per token becomes a price per million, a long name and description are cut; Anthropic and OpenAI-compatible
// models come newest first, Gemini's in the answer's order.
const LIST_ROWS: readonly ListRow[] = [
  {
    kind: 'anthropic',
    url: 'https://api.anthropic.com/v1/models?limit=1000',
    page: {
      data: [
        {
          type: 'model',
          id: 'claude-old',
          display_name: 'Old',
          created_at: '2025-01-01T00:00:00Z',
          max_input_tokens: 200_000,
          max_tokens: 64_000,
          capabilities: {
            effort: {
              supported: true,
              low: { supported: true },
              medium: { supported: false },
              high: { supported: true },
              max: { supported: true },
              xhigh: null,
              ultra: { supported: true },
            },
            thinking: { supported: true },
            image_input: { supported: true },
            pdf_input: { supported: true },
          },
        },
        {
          type: 'model',
          id: 'claude-new',
          display_name: LONG_NAME,
          created_at: '2026-01-01T00:00:00Z',
          max_input_tokens: null,
          max_tokens: null,
          capabilities: {
            effort: { supported: false },
            thinking: { supported: true },
            image_input: { supported: false },
            pdf_input: { supported: false },
          },
        },
        {
          type: 'model',
          id: 'claude-plain',
          created_at: '2024-01-01T00:00:00Z',
          capabilities: null,
        },
      ],
      has_more: false,
      last_id: 'claude-plain',
    },
    models: [
      {
        ...unreported('local/claude-new'),
        name: 'N'.repeat(80),
        reasoningLevels: ['low', 'medium', 'high'],
      },
      {
        ...unreported('local/claude-old'),
        name: 'Old',
        contextWindowTokens: 200_000,
        maxOutputTokens: 64_000,
        reasoningLevels: ['low', 'high', 'max'],
        vision: true,
        pdfInput: true,
      },
      unreported('local/claude-plain'),
    ],
  },
  {
    kind: 'gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
    page: {
      models: [
        {
          name: 'models/gemini-pro',
          displayName: 'Gemini Pro',
          description: LONG_DESCRIPTION,
          inputTokenLimit: 1_048_576,
          outputTokenLimit: 65_536,
          supportedGenerationMethods: ['generateContent', 'countTokens'],
          thinking: true,
        },
        {
          name: 'models/text-embedding',
          displayName: 'Embedding',
          description: 'Embeds texts',
          inputTokenLimit: 2048,
          outputTokenLimit: 1,
          supportedGenerationMethods: ['embedContent'],
        },
      ],
    },
    models: [
      {
        ...unreported('local/gemini-pro'),
        name: 'Gemini Pro',
        contextWindowTokens: 1_048_576,
        maxOutputTokens: 65_536,
        reasoningLevels: ['low', 'medium', 'high'],
        description: 'D'.repeat(500),
      },
      {
        id: 'local/text-embedding',
        purpose: 'embedding',
        name: 'Embedding',
      },
    ],
  },
  {
    kind: 'openai_compatible',
    url: 'https://api.openai.com/v1/models',
    page: {
      object: 'list',
      data: [
        {
          id: 'vendor/router-model',
          name: 'Router',
          created: 1_700_000_000,
          context_length: 128_000,
          top_provider: { max_completion_tokens: 16_000 },
          supported_parameters: ['tools', 'reasoning'],
          reasoning: { supported_efforts: ['minimal', 'high', 'turbo'] },
          architecture: { input_modalities: ['text', 'image', 'file'] },
          description: 'Routed',
          pricing: {
            prompt: '0.000003',
            completion: '0.000015',
            input_cache_write: '-1',
            input_cache_read: '0.0000003',
          },
        },
        {
          id: 'served-model',
          created: 1_800_000_000,
          max_input_tokens: 32_000,
          max_output_tokens: 4000,
          tool_call: false,
          reasoning: true,
        },
        { id: 'gpt-plain', object: 'model', created: 1_600_000_000 },
      ],
    },
    models: [
      {
        ...unreported('local/served-model'),
        contextWindowTokens: 32_000,
        maxOutputTokens: 4000,
        reasoningLevels: ['low', 'medium', 'high'],
        toolCalling: false,
      },
      {
        ...unreported('local/vendor/router-model'),
        name: 'Router',
        contextWindowTokens: 128_000,
        maxOutputTokens: 16_000,
        reasoningLevels: ['minimal', 'high'],
        vision: true,
        pdfInput: true,
        description: 'Routed',
        prices: {
          inputUsdPerMTok: 3,
          outputUsdPerMTok: 15,
          cacheWriteUsdPerMTok: null,
          cacheReadUsdPerMTok: 0.3,
        },
      },
      unreported('local/gpt-plain'),
    ],
  },
];

/** A provider whose every page answers after `delayMs`, unless the request is aborted first. */
function slowPages(
  pages: Readonly<Record<string, unknown>>,
  delayMs: number,
): Fetch {
  return (url, init) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          resolve(new Response(JSON.stringify(pages[url]), { status: 200 })),
        delayMs,
      );
      init.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(init.signal?.reason);
      });
    });
}

const ANTHROPIC_PAGES = {
  'https://api.anthropic.com/v1/models?limit=1000': {
    data: [{ id: 'claude-a', created_at: '2025-01-01T00:00:00Z' }],
    has_more: true,
    last_id: 'claude-a',
  },
  'https://api.anthropic.com/v1/models?limit=1000&after_id=claude-a': {
    data: [{ id: 'claude-b', created_at: '2026-01-01T00:00:00Z' }],
    has_more: false,
    last_id: 'claude-b',
  },
};

describe('provider model list load', () => {
  it.each(LIST_ROWS)('$kind reads its page', async (row) => {
    const sent: string[] = [];
    network(paged({ [row.url]: row.page }, sent));
    await expect(loadProviderModels(connectionOf(row.kind))).resolves.toEqual({
      result: 'works',
      models: row.models,
    });
    expect(sent).toEqual([row.url]);
  });

  // AC-01.2, KD-2: the models of every page, by the kind's cursor; Anthropic's newest first across pages.
  it.each([
    {
      kind: 'anthropic' as const,
      pages: ANTHROPIC_PAGES,
      ids: ['local/claude-b', 'local/claude-a'],
    },
    {
      kind: 'gemini' as const,
      pages: {
        'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000':
          {
            models: [{ name: 'models/gemini-a' }],
            nextPageToken: 'page-2',
          },
        'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&pageToken=page-2':
          { models: [{ name: 'models/gemini-b' }] },
      },
      ids: ['local/gemini-a', 'local/gemini-b'],
    },
  ])('$kind reads every page', async ({ kind, pages, ids }) => {
    const sent: string[] = [];
    network(paged(pages, sent));
    const load = await loadProviderModels(connectionOf(kind));
    expect(sent).toEqual(Object.keys(pages));
    expect(
      load.result === 'works' ? load.models.map((model) => model.id) : load,
    ).toEqual(ids);
  });

  // AC-01.5, KD-2, NFR-02: a refusal is the check's; a 2xx that is no model list and a provider slower than one
  // timeout over all pages (each page alone is in time) are `unreachable`.
  it.each([
    {
      name: '401',
      kind: 'gemini' as const,
      fetch: answering(401, 'invalid key', []),
      timeoutMs: undefined,
      result: 'key_rejected',
    },
    {
      name: '2xx with {}',
      kind: 'anthropic' as const,
      fetch: answering(200, '{}', []),
      timeoutMs: undefined,
      result: 'unreachable',
    },
    {
      name: '2xx that is not JSON',
      kind: 'openai_compatible' as const,
      fetch: answering(200, '<html>', []),
      timeoutMs: undefined,
      result: 'unreachable',
    },
    {
      name: 'two pages slower together than the timeout',
      kind: 'anthropic' as const,
      fetch: slowPages(ANTHROPIC_PAGES, 60),
      timeoutMs: 90,
      result: 'unreachable',
    },
  ])('$name gives $result', async ({ kind, fetch, timeoutMs, result }) => {
    network(fetch, timeoutMs);
    const load = await loadProviderModels(connectionOf(kind));
    expect(load).toEqual({ result, message: expect.stringMatching(/\S/) });
  });
});
