import { describe, expect, it } from 'vitest';
import { catalogModel, modelProviderView } from '@/test/fixtures';
import type { ModelPurpose } from '@overture-os/contracts';
import {
  catalogueReadiness,
  modelOptions,
  modelUnavailableReason,
  type ModelOptionSource,
  type ModelPlace,
} from '@/components/model-options';

const providers = [
  modelProviderView({ name: 'anthropic' }),
  modelProviderView({
    name: 'google',
    kind: 'gemini',
    enabled: false,
    state: 'disabled',
  }),
  modelProviderView({
    name: 'local',
    kind: 'openai_compatible',
    apiKeySet: false,
    apiKeyLast4: null,
    state: 'key_missing',
  }),
];

const catalog = [
  catalogModel({ id: 'google/gemini-2.5-flash', name: 'Gemini 2.5 Flash' }),
  catalogModel({
    id: 'anthropic/claude-sonnet-4-5',
    name: 'Claude Sonnet 4.5',
  }),
  catalogModel({
    id: 'google/gemini-embedding-001',
    name: 'Gemini Embedding',
    purpose: 'embedding',
    inputUsdPerMTok: 0.15,
    dimensions: 768,
  }),
  catalogModel({ id: 'anthropic/claude-haiku-4-5', name: 'Claude Haiku 4.5' }),
  catalogModel({
    id: 'anthropic/claude-gemma',
    name: 'Gemma',
    toolCalling: false,
  }),
  catalogModel({
    id: 'anthropic/claude-old',
    name: 'Old',
    enabled: false,
  }),
];

/** An employee's models (`MyModel` mapped to the source's fields): one with its quota used up, one without tools. */
const employeeModels = [
  { id: 'anthropic/claude-haiku-4-5', name: 'Haiku', purpose: 'chat' as const },
  {
    id: 'anthropic/claude-spent',
    name: 'Spent',
    purpose: 'chat' as const,
    exhausted: true,
  },
  {
    id: 'anthropic/claude-gemma',
    name: 'Gemma',
    purpose: 'chat' as const,
    toolCalling: false,
  },
];

const readiness = (modelId: string) =>
  modelUnavailableReason(modelId, providers);

/** The options of `place` as `[id, reason]`, from the catalogue unless the employee's models are given. */
const offered = (
  place: ModelPlace,
  {
    purpose = 'chat',
    selected = null,
    models = catalog,
  }: {
    purpose?: ModelPurpose;
    selected?: string | null;
    models?: readonly ModelOptionSource[];
  } = {},
) =>
  modelOptions({
    models,
    purpose,
    place,
    readinessOf: catalogueReadiness(catalog, providers),
    selected,
    locale: 'en',
  }).map((option) => [option.value, option.unavailableReason]);

// AC-13.3, AC-14.1: a model of a provider that does not work gets its reason.
// model-catalogue AC-06.1, AC-06.3, AC-19.2, AC-19.3, AC-04.2 (MK-07): what each place offers and why a model cannot be
// chosen there; a disabled model or one of a broken provider is offered only as the chosen one; purposes never mix.
describe('model readiness and choice options (KD-5, MK-07)', () => {
  it.each<[string, () => unknown, unknown]>([
    [
      'a model whose provider is missing',
      () => readiness('openai/gpt-5'),
      'provider_missing',
    ],
    [
      'a model of a disabled provider',
      () => readiness('google/gemini-2.5-flash'),
      'provider_disabled',
    ],
    [
      'a model of a provider without a needed key',
      () => readiness('local/Qwen/Qwen3-32B'),
      'provider_key_missing',
    ],
    [
      'a model of a ready provider',
      () => readiness('anthropic/claude-haiku-4-5'),
      null,
    ],
    [
      'agent editor: a model without tools is unavailable; off and broken ones are not offered',
      () => offered('agent'),
      [
        ['anthropic/claude-haiku-4-5', null],
        ['anthropic/claude-sonnet-4-5', null],
        ['anthropic/claude-gemma', 'tools_not_supported'],
      ],
    ],
    [
      "agent editor on the employee's models: a used-up quota makes a model unavailable",
      () => offered('agent', { models: employeeModels }),
      [
        ['anthropic/claude-gemma', 'tools_not_supported'],
        ['anthropic/claude-haiku-4-5', null],
        ['anthropic/claude-spent', 'quota_exhausted'],
      ],
    ],
    [
      'default chat model: a model without tools is unavailable',
      () => offered('default'),
      [
        ['anthropic/claude-haiku-4-5', null],
        ['anthropic/claude-sonnet-4-5', null],
        ['anthropic/claude-gemma', 'tools_not_supported'],
      ],
    ],
    [
      'grant: a model without tools can be chosen',
      () => offered('grant', { models: employeeModels }),
      [
        ['anthropic/claude-gemma', null],
        ['anthropic/claude-haiku-4-5', null],
        ['anthropic/claude-spent', null],
      ],
    ],
    [
      'the chosen disabled model is offered, unavailable as off',
      () => offered('default', { selected: 'anthropic/claude-old' }),
      [
        ['anthropic/claude-haiku-4-5', null],
        ['anthropic/claude-sonnet-4-5', null],
        ['anthropic/claude-gemma', 'tools_not_supported'],
        ['anthropic/claude-old', 'model_disabled'],
      ],
    ],
    [
      'the chosen model of a disabled provider is offered with its reason',
      () => offered('agent', { selected: 'google/gemini-2.5-flash' }),
      [
        ['anthropic/claude-haiku-4-5', null],
        ['anthropic/claude-sonnet-4-5', null],
        ['anthropic/claude-gemma', 'tools_not_supported'],
        ['google/gemini-2.5-flash', 'provider_disabled'],
      ],
    ],
    [
      'embedding default: only embedding models, with their dimensions',
      () =>
        modelOptions({
          models: catalog,
          purpose: 'embedding',
          place: 'default',
          readinessOf: readiness,
          selected: 'google/gemini-embedding-001',
          locale: 'en',
        }),
      [
        {
          value: 'google/gemini-embedding-001',
          name: 'Gemini Embedding',
          provider: 'google',
          dimensions: 768,
          unavailableReason: 'provider_disabled',
        },
      ],
    ],
  ])('%s', (_name, actual, expected) => {
    expect(actual()).toEqual(expected);
  });
});
