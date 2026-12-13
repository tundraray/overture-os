import type { ModelVerdict } from '@overture-os/agents';
import type { CatalogModel } from '@overture-os/contracts';
import { effectiveAccess } from './effective-access';
import type { GrantRow } from './grant-rows';
import { embeddingVerdict, modelVerdict } from './model-verdict';

const A = 'anthropic/a';
const B = 'anthropic/b';
const MONTH = '2026-11';

const PRICES = {
  inputUsdPerMTok: 1,
  outputUsdPerMTok: 5,
  cacheWriteUsdPerMTok: 1.25,
  cacheReadUsdPerMTok: 0.1,
};
const LONG_PRICES = {
  inputUsdPerMTok: 2,
  outputUsdPerMTok: 7.5,
  cacheWriteUsdPerMTok: 2.5,
  cacheReadUsdPerMTok: 0.2,
};
/** The catalogue row of `A` with one price. */
const MODEL_A = {
  id: A,
  name: 'A',
  purpose: 'chat',
  provider: 'anthropic',
  prices: PRICES,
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
} satisfies CatalogModel;
/** An embedding model of the catalogue under an allow (model-providers design-core.md, `AccessGate.model`). */
const EMBEDDING = {
  id: 'google/e',
  name: 'E',
  purpose: 'embedding',
  provider: 'google',
  inputUsdPerMTok: 0.15,
  dimensions: 768,
  enabled: true,
} satisfies CatalogModel;
const ROLE = { kind: 'role', id: 'r1' } as const;
const allowEmbedding: GrantRow = {
  id: 'g5',
  holder: ROLE,
  effect: 'allow',
  target: { kind: 'model', model: EMBEDDING.id },
  quotaUsd: null,
};
const ALLOWED: ModelVerdict = {
  kind: 'allowed',
  price: { prices: PRICES, longContext: null },
  reasoningLevels: [],
  vision: false,
  pdfInput: false,
  maxOutputTokens: null,
  contextWindowTokens: null,
};

const allowA20: GrantRow = {
  id: 'g1',
  holder: ROLE,
  effect: 'allow',
  target: { kind: 'model', model: A },
  quotaUsd: 20,
};
const allowANoQuota: GrantRow = {
  id: 'g2',
  holder: ROLE,
  effect: 'allow',
  target: { kind: 'model', model: A },
  quotaUsd: null,
};
const allowB: GrantRow = {
  id: 'g3',
  holder: ROLE,
  effect: 'allow',
  target: { kind: 'model', model: B },
  quotaUsd: null,
};
const allowServer: GrantRow = {
  id: 'g4',
  holder: ROLE,
  effect: 'allow',
  target: { kind: 'server', server: 's' },
  quotaUsd: null,
};

type Row = {
  name: string;
  active: boolean;
  /** `null` — the model is outside the catalogue. */
  catalogued: CatalogModel | null;
  grants: GrantRow[];
  spentUsd: number;
  /** `true` — the platform pays (a nightly review); absent — the user. */
  platformSpend?: boolean;
  expected: ModelVerdict;
};

// design-access.md, UC-5: AC-16.3, AC-20.2, AC-21.4, DC-6, DC-8.
describe('the model verdict checks the user, the catalogue, the rights and the quota in this order', () => {
  it.each<Row>([
    {
      name: 'a disabled user is refused even for a model outside the catalogue',
      active: false,
      catalogued: null,
      grants: [allowA20],
      spentUsd: 0,
      expected: { kind: 'refused', reason: 'owner_disabled' },
    },
    {
      name: 'a model outside the catalogue is not connected',
      active: true,
      catalogued: null,
      grants: [allowA20],
      spentUsd: 0,
      expected: { kind: 'refused', reason: 'model_not_connected' },
    },
    {
      name: 'an embedding model is not connected for a model call, even under an allow',
      active: true,
      catalogued: EMBEDDING,
      grants: [allowEmbedding],
      spentUsd: 0,
      expected: { kind: 'refused', reason: 'model_not_connected' },
    },
    {
      // model-catalogue AC-04.3: the model's property goes before the rights.
      name: 'a disabled model is refused as disabled, even without a right to it',
      active: true,
      catalogued: { ...MODEL_A, enabled: false, toolCalling: false },
      grants: [allowB],
      spentUsd: 0,
      expected: { kind: 'refused', reason: 'model_disabled' },
    },
    {
      // model-catalogue AC-06.2: an agent standing on a model without tool calling fails its step.
      name: 'an enabled model without tool calling is refused before the rights',
      active: true,
      catalogued: { ...MODEL_A, toolCalling: false },
      grants: [allowB],
      spentUsd: 0,
      expected: { kind: 'refused', reason: 'tools_not_supported' },
    },
    {
      name: 'no model allowed at all',
      active: true,
      catalogued: MODEL_A,
      grants: [allowServer],
      spentUsd: 0,
      expected: { kind: 'refused', reason: 'no_models_allowed' },
    },
    {
      name: 'another model allowed',
      active: true,
      catalogued: MODEL_A,
      grants: [allowB],
      spentUsd: 0,
      expected: { kind: 'refused', reason: 'model_not_allowed' },
    },
    {
      name: 'spend equal to the quota',
      active: true,
      catalogued: MODEL_A,
      grants: [allowA20],
      spentUsd: 20,
      expected: {
        kind: 'refused',
        reason: 'quota_exhausted',
        spentUsd: 20,
        quotaUsd: 20,
        month: MONTH,
      },
    },
    {
      // daily-learning: the nightly review is platform spend, so a spent quota does not stop it.
      name: 'spend over the quota when the platform pays',
      active: true,
      catalogued: MODEL_A,
      grants: [allowA20],
      spentUsd: 25,
      platformSpend: true,
      expected: ALLOWED,
    },
    {
      // daily-learning: the platform's spend still needs the user's right to the model.
      name: 'another model allowed when the platform pays',
      active: true,
      catalogued: MODEL_A,
      grants: [allowB],
      spentUsd: 0,
      platformSpend: true,
      expected: { kind: 'refused', reason: 'model_not_allowed' },
    },
    {
      name: 'spend a cent below the quota',
      active: true,
      catalogued: MODEL_A,
      grants: [allowA20],
      spentUsd: 19.99,
      expected: ALLOWED,
    },
    {
      name: 'no spend this month under a quota',
      active: true,
      catalogued: MODEL_A,
      grants: [allowA20],
      spentUsd: 0,
      expected: ALLOWED,
    },
    {
      name: 'any spend without a limit',
      active: true,
      catalogued: MODEL_A,
      grants: [allowANoQuota],
      spentUsd: 1_000_000,
      expected: ALLOWED,
    },
    {
      name: 'a long-context tier of the catalogue is the price tier above its input size',
      active: true,
      catalogued: {
        ...MODEL_A,
        longContext: { aboveInputTokens: 200_000, prices: LONG_PRICES },
      },
      grants: [allowANoQuota],
      spentUsd: 0,
      expected: {
        kind: 'allowed',
        price: {
          prices: PRICES,
          longContext: { aboveInputTokens: 200_000, prices: LONG_PRICES },
        },
        reasoningLevels: [],
        vision: false,
        pdfInput: false,
        maxOutputTokens: null,
        contextWindowTokens: null,
      },
    },
    {
      // model-catalogue KD-1, KD-7: the call reads the levels, the PDF mark and the answer limit only from the verdict,
      // and the step its compaction threshold.
      name: 'an allowed call carries the reasoning levels, the PDF mark, the answer limit and the context window of the catalogue',
      active: true,
      catalogued: {
        ...MODEL_A,
        reasoningLevels: ['low', 'high'],
        pdfInput: true,
        maxOutputTokens: 64_000,
        contextWindowTokens: 200_000,
      },
      grants: [allowANoQuota],
      spentUsd: 0,
      expected: {
        kind: 'allowed',
        price: { prices: PRICES, longContext: null },
        reasoningLevels: ['low', 'high'],
        vision: false,
        pdfInput: true,
        maxOutputTokens: 64_000,
        contextWindowTokens: 200_000,
      },
    },
    {
      // conversation-files AC-07.1: without the mark in the verdict images go to the model as a line, not bytes.
      name: 'an allowed call carries the vision mark of the catalogue',
      active: true,
      catalogued: { ...MODEL_A, vision: true },
      grants: [allowANoQuota],
      spentUsd: 0,
      expected: {
        kind: 'allowed',
        price: { prices: PRICES, longContext: null },
        reasoningLevels: [],
        vision: true,
        pdfInput: false,
        maxOutputTokens: null,
        contextWindowTokens: null,
      },
    },
  ])(
    '$name',
    ({ active, catalogued, grants, spentUsd, platformSpend, expected }) => {
      const verdict = modelVerdict({
        active,
        catalogued: catalogued ?? undefined,
        access: effectiveAccess(grants),
        platformSpend: platformSpend ?? false,
        spentUsd,
        month: MONTH,
      });
      expect(verdict).toEqual(expected);
    },
  );
});

// model-providers design-core.md KD-6; model-catalogue AC-04.5: no right and no quota is read.
describe('the embedding verdict checks the user, the chosen default and whether it is enabled', () => {
  it.each<{
    name: string;
    input: Parameters<typeof embeddingVerdict>[0];
    expected: unknown;
  }>([
    {
      name: 'a disabled user',
      input: { active: false, model: EMBEDDING },
      expected: { kind: 'refused', reason: 'owner_disabled' },
    },
    {
      name: 'no default embedding model chosen',
      input: { active: true, model: undefined },
      expected: { kind: 'refused', reason: 'model_not_configured' },
    },
    {
      name: 'AC-04.5: a disabled default embedding model',
      input: { active: true, model: { ...EMBEDDING, enabled: false } },
      expected: { kind: 'refused', reason: 'model_disabled' },
    },
    {
      name: 'an enabled default carries its id, price and dimensions',
      input: { active: true, model: EMBEDDING },
      expected: {
        kind: 'allowed',
        model: 'google/e',
        inputUsdPerMTok: 0.15,
        dimensions: 768,
      },
    },
  ])('$name', ({ input, expected }) => {
    expect(embeddingVerdict(input)).toEqual(expected);
  });
});
