import { describe, expect, it } from 'vitest';
import {
  CreateCatalogModelBodySchema,
  CreateCatalogModelsBodySchema,
  UpdateCatalogModelBodySchema,
  modelProvider,
  recommendedReasoningLevel,
  sentReasoningLevel,
  type ModelReasoningLevel,
  type ReasoningLevel,
} from './access';

// One row type for both bodies: the table mixes the two schemas.
type Row = {
  label: string;
  schema: { safeParse: (body: unknown) => { success: boolean } };
  body: Record<string, unknown>;
  valid: boolean;
};
const create = CreateCatalogModelBodySchema;
const update = UpdateCatalogModelBodySchema;

const prices = {
  inputUsdPerMTok: 1,
  outputUsdPerMTok: 5,
  cacheWriteUsdPerMTok: 1.25,
  cacheReadUsdPerMTok: 0.1,
};
const model = {
  id: 'anthropic/claude-haiku-5-5',
  name: 'Haiku',
  purpose: 'chat',
  prices,
  longContext: null,
};

// DD Security Considerations / Input Validation, ADR-0018: the schema is the boundary that keeps an
// invalid catalogue body from reaching the service.
describe('catalogue bodies: a model id is `<provider>/<name>` split at the first slash, and an update changes at least one field', () => {
  it.each<Row>([
    {
      label: 'id anthropic/a/b',
      schema: create,
      body: { ...model, id: 'anthropic/a/b' },
      valid: true,
    },
    {
      label: 'id local/Qwen/Qwen3-32B',
      schema: create,
      body: { ...model, id: 'local/Qwen/Qwen3-32B' },
      valid: true,
    },
    {
      label: 'id Foo/x',
      schema: create,
      body: { ...model, id: 'Foo/x' },
      valid: false,
    },
    {
      label: 'id x',
      schema: create,
      body: { ...model, id: 'x' },
      valid: false,
    },
    {
      label: 'id a/',
      schema: create,
      body: { ...model, id: 'a/' },
      valid: false,
    },
    {
      label: 'id a/b c',
      schema: create,
      body: { ...model, id: 'a/b c' },
      valid: false,
    },
    { label: 'empty update', schema: update, body: {}, valid: false },
  ])('$label -> valid: $valid', ({ schema, body, valid }) => {
    expect(schema.safeParse(body).success).toBe(valid);
  });

  it('takes the provider from the part before the first slash', () => {
    expect(modelProvider('local/Qwen/Qwen3-32B')).toBe('local');
  });
});

const embedding = {
  id: 'gemini/text-embedding-005',
  name: 'Embeddings',
  purpose: 'embedding',
  inputUsdPerMTok: 0.15,
  dimensions: 768,
};

// model-catalogue AC-03.2, AC-03.5, AC-05.3: a wrong limit or level, or a chat field on an embedding model, is refused
// by the schema before it reaches the catalogue rules.
describe('catalogue bodies: the new chat fields take only their values and only on a chat model', () => {
  it.each<Row>([
    {
      label: 'levels low, high',
      schema: create,
      body: { ...model, reasoningLevels: ['low', 'high'] },
      valid: true,
    },
    {
      label: 'limit 0',
      schema: create,
      body: { ...model, maxOutputTokens: 0 },
      valid: false,
    },
    {
      label: 'limit 1.5',
      schema: update,
      body: { maxOutputTokens: 1.5 },
      valid: false,
    },
    {
      label: 'limit null on update',
      schema: update,
      body: { maxOutputTokens: null },
      valid: true,
    },
    {
      label: 'repeated level',
      schema: update,
      body: { reasoningLevels: ['low', 'low'] },
      valid: false,
    },
    {
      label: 'level off',
      schema: create,
      body: { ...model, reasoningLevels: ['off'] },
      valid: false,
    },
    {
      label: 'description of 501 characters',
      schema: create,
      body: { ...model, description: 'x'.repeat(501) },
      valid: false,
    },
    {
      label: 'embedding model',
      schema: create,
      body: embedding,
      valid: true,
    },
    {
      label: 'embedding model with toolCalling',
      schema: create,
      body: { ...embedding, toolCalling: false },
      valid: false,
    },
    {
      label: 'embedding model with reasoningLevels',
      schema: create,
      body: { ...embedding, reasoningLevels: [] },
      valid: false,
    },
    {
      label: 'embedding model with main',
      schema: create,
      body: { ...embedding, main: true },
      valid: false,
    },
  ])('$label -> valid: $valid', ({ schema, body, valid }) => {
    expect(schema.safeParse(body).success).toBe(valid);
  });
});

// model-catalogue KD-3, AC-02.2: the list holds one to 1000 models, and an error names its model by index.
describe('create body: a list of models whose errors carry the model index', () => {
  it.each([
    { label: 'one model', models: [model], valid: true },
    { label: 'empty list', models: [], valid: false },
    {
      label: '1001 models',
      models: Array.from({ length: 1001 }, (_, index) => ({
        ...model,
        id: `anthropic/m${index}`,
      })),
      valid: false,
    },
  ])('$label -> valid: $valid', ({ models, valid }) => {
    expect(CreateCatalogModelsBodySchema.safeParse({ models }).success).toBe(
      valid,
    );
  });

  it('starts the path of an error in the third model with models.2', () => {
    const result = CreateCatalogModelsBodySchema.safeParse({
      models: [model, embedding, { ...model, prices: {} }],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path.slice(0, 2)).toEqual(['models', 2]);
  });
});

// model-catalogue runtime DD, table «Как правило уровня выбирает уровень запроса» (KD-1, AC-10.1,
// AC-10.2, AC-10.3) and `recommendedReasoningLevel` (KD-3, AC-09.2, AC-09.4).
describe('reasoning level rule: a call goes on a level the model has, `off` only to a model without levels', () => {
  const levels = (...list: ModelReasoningLevel[]): ModelReasoningLevel[] =>
    list;
  it.each<[string, ModelReasoningLevel[], ReasoningLevel, ReasoningLevel]>([
    ['no levels, any request: no setting', [], 'high', 'off'],
    [
      'the requested level is the model level',
      levels('low', 'medium', 'high'),
      'medium',
      'medium',
    ],
    [
      'off on a reasoning model: its lowest level',
      levels('low', 'medium', 'high'),
      'off',
      'low',
    ],
    [
      'above the model: the nearest lower level',
      levels('low', 'medium', 'high'),
      'max',
      'high',
    ],
    [
      'below the model: its lowest level',
      levels('medium', 'high'),
      'low',
      'medium',
    ],
    ['the top level kept', levels('xhigh', 'max'), 'max', 'max'],
    [
      'levels listed out of order: still the nearest lower',
      levels('high', 'low'),
      'medium',
      'low',
    ],
  ])('%s', (_label, modelLevels, requested, sent) => {
    expect(sentReasoningLevel(requested, modelLevels)).toBe(sent);
  });

  it.each<[string, ModelReasoningLevel[], ReasoningLevel]>([
    ['a list with medium: medium', levels('low', 'medium', 'high'), 'medium'],
    ['a list without medium: the lowest', levels('xhigh', 'high'), 'high'],
    ['an empty list: off', [], 'off'],
  ])('recommended level, %s', (_label, modelLevels, recommended) => {
    expect(recommendedReasoningLevel(modelLevels)).toBe(recommended);
  });
});
