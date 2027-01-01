import { delay, http, HttpResponse } from 'msw';

import type { ModelProviderView, ProviderModel } from '@overture-os/contracts';
import {
  catalogModel,
  modelProviderView,
} from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { modelDefaults } from '@/test/fixtures';
import { uses } from '../handlers';

export const ANTHROPIC = modelProviderView({ catalogModels: 2 });

export const GATEWAY = modelProviderView({
  name: 'gateway',
  kind: 'openai_compatible',
  baseUrl: 'http://vllm.corp.example:8000/v1',
  apiKeySet: false,
  apiKeyLast4: null,
  keyRequired: false,
  catalogModels: 1,
});

const GOOGLE = modelProviderView({
  name: 'google',
  kind: 'gemini',
  enabled: false,
  apiKeySet: false,
  apiKeyLast4: null,
  state: 'disabled',
  catalogModels: 0,
});

export const PROVIDERS: ModelProviderView[] = [ANTHROPIC, GATEWAY, GOOGLE];

export const CHAT_MODEL = 'anthropic/claude-haiku-4-5';
const EMBEDDING_MODEL = 'gateway/bge-m3';

export const CATALOG = [
  catalogModel({
    id: CHAT_MODEL,
    name: 'Claude Haiku 4.5',
    contextWindowTokens: 200_000,
    maxOutputTokens: 64_000,
    vision: true,
    pdfInput: true,
    main: true,
    description: 'Fast and cheap, for everyday tasks',
  }),
  catalogModel({
    id: 'anthropic/claude-sonnet-4-5',
    reasoningLevels: ['low', 'medium', 'high'],
    contextWindowTokens: 1_000_000,
    longContext: {
      aboveInputTokens: 200_000,
      prices: {
        inputUsdPerMTok: 6,
        outputUsdPerMTok: 22.5,
        cacheWriteUsdPerMTok: 7.5,
        cacheReadUsdPerMTok: 0.6,
      },
    },
  }),
  catalogModel({
    id: EMBEDDING_MODEL,
    name: 'BGE M3',
    purpose: 'embedding',
    inputUsdPerMTok: 0.02,
    dimensions: 1024,
  }),
  catalogModel({
    id: 'oldproxy/llama-3-3',
    name: 'Llama 3.3 70B',
    enabled: false,
  }),
];

export const DEFAULTS = modelDefaults({
  chatModel: CHAT_MODEL,
  embeddingModel: EMBEDDING_MODEL,
});

export const catalogHandler = http.get('/api/admin/models', () =>
  HttpResponse.json(CATALOG),
);

export const providersHandler = http.get('/api/admin/model-providers', () =>
  HttpResponse.json(PROVIDERS),
);

export const defaultsHandler = http.get('/api/admin/model-defaults', () =>
  HttpResponse.json(DEFAULTS),
);

const chatModel = (
  id: string,
  name: string,
  inCatalogue = false,
  price: number | null = null,
): ProviderModel => ({
  id,
  purpose: 'chat',
  name,
  contextWindowTokens: 200_000,
  maxOutputTokens: 32_000,
  reasoningLevels: [],
  toolCalling: true,
  vision: true,
  pdfInput: false,
  description: null,
  prices: {
    inputUsdPerMTok: price,
    outputUsdPerMTok: price === null ? null : price * 5,
    cacheWriteUsdPerMTok: price === null ? null : price * 1.25,
    cacheReadUsdPerMTok: price === null ? null : price / 10,
  },
  inCatalogue,
});

/** What the gateway answers: one model with prices, one without, one already added and an embedding one. */
export const GATEWAY_MODELS: ProviderModel[] = [
  chatModel('gateway/qwen3-235b', 'Qwen3 235B', false, 1),
  chatModel('gateway/glm-5', 'GLM 5'),
  chatModel('gateway/llama-3-3', 'Llama 3.3 70B', true),
  {
    id: 'gateway/nomic-embed',
    purpose: 'embedding',
    name: null,
    inCatalogue: false,
  },
];

/** A story whose read at `path` never ends. */
export const neverLoads = (path: string) =>
  uses(http.get(path, () => delay('infinite')));

/** A story whose read at `path` is refused. */
export const failsToLoad = (path: string) =>
  uses(http.get(path, () => apiError(500, 'INTERNAL', 'Internal error')));
