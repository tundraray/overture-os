import type { CatalogModel } from '@overture-os/contracts';
import {
  modelAdditionRule,
  modelDefaultsRule,
  modelUpdateRule,
  newCatalogModel,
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

// design-core.md and PUT /api/admin/model-defaults: AC-05.1, AC-05.2, AC-05.3, AC-06.2.
describe('the catalogue takes a model only on a known provider of a fitting kind, and a default only of its purpose', () => {
  it.each<Row>([
    {
      name: 'AC-05.1: an embedding model on a gemini provider is accepted',
      decide: () =>
        modelAdditionRule({ purpose: 'embedding', providerKind: 'gemini' }),
      expected: { kind: 'ok' },
    },
    {
      name: 'AC-05.2: an embedding model on an anthropic provider is refused',
      decide: () =>
        modelAdditionRule({ purpose: 'embedding', providerKind: 'anthropic' }),
      expected: { kind: 'invalid', reason: 'embeddings_not_supported' },
    },
    {
      name: 'a chat model on an anthropic provider is accepted',
      decide: () =>
        modelAdditionRule({ purpose: 'chat', providerKind: 'anthropic' }),
      expected: { kind: 'ok' },
    },
    {
      name: 'AC-05.3: a model of a provider that is not registered is refused',
      decide: () => modelAdditionRule({ purpose: 'chat', providerKind: null }),
      expected: { kind: 'invalid', reason: 'provider_unknown' },
    },
    {
      name: 'AC-06.2: an embedding model as the default chat model is refused',
      decide: () =>
        modelDefaultsRule([
          { purpose: 'chat', model: EMBEDDING.id, catalogued: EMBEDDING },
        ]),
      expected: { kind: 'invalid', reason: 'not_chat', model: EMBEDDING.id },
    },
    {
      name: 'AC-06.2: a chat model as the default embedding model is refused',
      decide: () =>
        modelDefaultsRule([
          { purpose: 'chat', model: CHAT.id, catalogued: CHAT },
          { purpose: 'embedding', model: CHAT.id, catalogued: CHAT },
        ]),
      expected: { kind: 'invalid', reason: 'not_embedding', model: CHAT.id },
    },
    {
      name: 'AC-06.2: a default outside the catalogue is refused',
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
      name: 'model-catalogue AC-06.1: a chat model without tool calling as the default chat model is refused',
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
      name: 'model-catalogue AC-04.2: a disabled model is accepted as a default',
      decide: () =>
        modelDefaultsRule([
          {
            purpose: 'chat',
            model: CHAT.id,
            catalogued: { ...CHAT, enabled: false },
          },
          {
            purpose: 'embedding',
            model: EMBEDDING.id,
            catalogued: { ...EMBEDDING, enabled: false },
          },
        ]),
      expected: { kind: 'ok' },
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

// context-window design-core.md, PATCH /api/admin/models/:id: AC-01.3, AC-01.4.
describe('an update sets, erases or keeps the context window of a chat model, and an embedding model refuses it', () => {
  const WINDOWED: CatalogModel = { ...CHAT, contextWindowTokens: 200_000 };
  it.each<Row>([
    {
      name: 'AC-01.4: a window on an embedding model is a field of the other purpose',
      decide: () => modelUpdateRule(EMBEDDING, { contextWindowTokens: 1000 }),
      expected: { kind: 'invalid', foreignFields: ['contextWindowTokens'] },
    },
    {
      name: 'AC-01.3: null erases the window',
      decide: () => modelUpdateRule(WINDOWED, { contextWindowTokens: null }),
      expected: {
        kind: 'ok',
        after: { ...WINDOWED, contextWindowTokens: null },
      },
    },
    {
      name: 'an update without the field keeps the window',
      decide: () => modelUpdateRule(WINDOWED, { name: 'Haiku 2' }),
      expected: { kind: 'ok', after: { ...WINDOWED, name: 'Haiku 2' } },
    },
    {
      name: 'a number sets the window',
      decide: () => modelUpdateRule(CHAT, { contextWindowTokens: 1000 }),
      expected: { kind: 'ok', after: { ...CHAT, contextWindowTokens: 1000 } },
    },
  ])('$name', ({ decide, expected }) => {
    expect(decide()).toEqual(expected);
  });
});

// model-catalogue KD-1, C3 «добавление», AC-03.1, AC-03.4, AC-04.6, AC-05.2: a new model takes the defaults, levels are
// kept ascending, and an update erases a nullable field only on `null`.
describe('a new model takes the catalogue defaults, and an update sets, erases or keeps the new fields', () => {
  const CHAT_BODY = {
    id: CHAT.id,
    name: CHAT.name,
    purpose: 'chat',
    prices: CHAT.prices,
    longContext: null,
  } as const;
  const LIMITED: CatalogModel = {
    ...CHAT,
    maxOutputTokens: 64_000,
    description: 'Fast',
  };
  it.each<Row>([
    {
      name: 'AC-03.4, AC-04.6: a chat model without the new fields is enabled, calls tools, reads no PDF and does not reason',
      decide: () => newCatalogModel(CHAT_BODY),
      expected: CHAT,
    },
    {
      name: 'levels high, low are kept as low, high',
      decide: () =>
        newCatalogModel({ ...CHAT_BODY, reasoningLevels: ['high', 'low'] }),
      expected: { ...CHAT, reasoningLevels: ['low', 'high'] },
    },
    {
      name: 'an embedding model is enabled',
      decide: () =>
        newCatalogModel({
          id: EMBEDDING.id,
          name: EMBEDDING.name,
          purpose: 'embedding',
          inputUsdPerMTok: EMBEDDING.inputUsdPerMTok,
          dimensions: EMBEDDING.dimensions,
        }),
      expected: EMBEDDING,
    },
    {
      name: 'AC-03.1: null erases the answer limit and the description',
      decide: () =>
        modelUpdateRule(LIMITED, { maxOutputTokens: null, description: null }),
      expected: { kind: 'ok', after: CHAT },
    },
    {
      name: 'an update without the fields keeps the limit and the description',
      decide: () => modelUpdateRule(LIMITED, { toolCalling: false }),
      expected: { kind: 'ok', after: { ...LIMITED, toolCalling: false } },
    },
    {
      name: 'updated levels are kept ascending',
      decide: () => modelUpdateRule(CHAT, { reasoningLevels: ['max', 'low'] }),
      expected: {
        kind: 'ok',
        after: { ...CHAT, reasoningLevels: ['low', 'max'] },
      },
    },
    {
      name: 'AC-05.2: main on an embedding model is a field of the other purpose',
      decide: () => modelUpdateRule(EMBEDDING, { main: true }),
      expected: { kind: 'invalid', foreignFields: ['main'] },
    },
    {
      name: 'AC-03.5: a chat field on an embedding model is a field of the other purpose',
      decide: () => modelUpdateRule(EMBEDDING, { toolCalling: true }),
      expected: { kind: 'invalid', foreignFields: ['toolCalling'] },
    },
    {
      name: 'an embedding model is disabled',
      decide: () => modelUpdateRule(EMBEDDING, { enabled: false }),
      expected: { kind: 'ok', after: { ...EMBEDDING, enabled: false } },
    },
  ])('$name', ({ decide, expected }) => {
    expect(decide()).toEqual(expected);
  });
});
