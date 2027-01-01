import type { CatalogModel } from '@overture-os/contracts';

import {
  modelAdditionRule,
  modelDefaultsRule,
  modelUpdateRule,
} from './catalogue-rules';

const CHAT: CatalogModel = {
  id: 'anthropic/claude-haiku-4-5',
  name: 'Haiku',
  purpose: 'chat',
  provider: 'anthropic',
  prices: {
    inputUsdPerMTok: 1,
    outputUsdPerMTok: 5,
    cacheWriteUsdPerMTok: 1.25,
    cacheReadUsdPerMTok: 0.1,
  },
  longContext: null,
  reasoningLevels: [],
  vision: false,
  contextWindowTokens: null,
  maxOutputTokens: null,
  toolCalling: true,
  pdfInput: false,
  description: null,
  main: false,
  enabled: true,
};

const EMBEDDING: CatalogModel = {
  id: 'google/gemini-embedding-001',
  name: 'Gemini embedding',
  purpose: 'embedding',
  provider: 'google',
  inputUsdPerMTok: 0.15,
  dimensions: 768,
  enabled: true,
};

type Row = { name: string; decide: () => unknown; expected: unknown };

describe('the catalogue takes a model only on a known provider of a fitting kind, and a default only of its purpose', () => {
  it.each<Row>([
    {
      name: 'an embedding model on an anthropic provider is refused',
      decide: () =>
        modelAdditionRule({ purpose: 'embedding', providerKind: 'anthropic' }),
      expected: { kind: 'invalid', reason: 'embeddings_not_supported' },
    },
    {
      name: 'a model of a provider that is not registered is refused',
      decide: () => modelAdditionRule({ purpose: 'chat', providerKind: null }),
      expected: { kind: 'invalid', reason: 'provider_unknown' },
    },
    {
      name: 'an embedding model as the default chat model is refused',
      decide: () =>
        modelDefaultsRule([
          { purpose: 'chat', model: EMBEDDING.id, catalogued: EMBEDDING },
        ]),
      expected: { kind: 'invalid', reason: 'not_chat', model: EMBEDDING.id },
    },
    {
      name: 'a chat model as the default embedding model is refused',
      decide: () =>
        modelDefaultsRule([
          { purpose: 'chat', model: CHAT.id, catalogued: CHAT },
          { purpose: 'embedding', model: CHAT.id, catalogued: CHAT },
        ]),
      expected: { kind: 'invalid', reason: 'not_embedding', model: CHAT.id },
    },
    {
      name: 'a default outside the catalogue is refused',
      decide: () =>
        modelDefaultsRule([
          { purpose: 'chat', model: 'anthropic/gone', catalogued: undefined },
        ]),
      expected: {
        kind: 'invalid',
        reason: 'model_unknown',
        model: 'anthropic/gone',
      },
    },
    {
      name: 'a chat model without tool calling as the default chat model is refused',
      decide: () =>
        modelDefaultsRule([
          {
            purpose: 'chat',
            model: CHAT.id,
            catalogued: { ...CHAT, toolCalling: false },
          },
        ]),
      expected: {
        kind: 'invalid',
        reason: 'tools_not_supported',
        model: CHAT.id,
      },
    },
    {
      name: 'defaults of their purposes are accepted',
      decide: () =>
        modelDefaultsRule([
          { purpose: 'chat', model: CHAT.id, catalogued: CHAT },
          { purpose: 'embedding', model: EMBEDDING.id, catalogued: EMBEDDING },
        ]),
      expected: { kind: 'ok' },
    },
  ])('$name', ({ decide, expected }) => {
    expect(decide()).toEqual(expected);
  });
});

describe('a model update erases or keeps the optional fields', () => {
  const LIMITED: CatalogModel = {
    ...CHAT,
    contextWindowTokens: 200_000,
    maxOutputTokens: 64_000,
    description: 'Fast',
  };

  it.each<Row>([
    {
      name: 'null erases the context window, the answer limit and the description',
      decide: () =>
        modelUpdateRule(LIMITED, {
          contextWindowTokens: null,
          maxOutputTokens: null,
          description: null,
        }),
      expected: { kind: 'ok', after: CHAT },
    },
    {
      name: 'an update without the fields keeps the window, the limit and the description',
      decide: () => modelUpdateRule(LIMITED, { toolCalling: false }),
      expected: { kind: 'ok', after: { ...LIMITED, toolCalling: false } },
    },
    {
      name: 'chat fields on an embedding model are fields of the other purpose',
      decide: () =>
        modelUpdateRule(EMBEDDING, {
          contextWindowTokens: 1000,
          toolCalling: true,
          main: true,
        }),
      expected: {
        kind: 'invalid',
        foreignFields: ['contextWindowTokens', 'toolCalling', 'main'],
      },
    },
  ])('$name', ({ decide, expected }) => {
    expect(decide()).toEqual(expected);
  });
});
