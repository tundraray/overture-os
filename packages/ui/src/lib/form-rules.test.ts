import { describe, expect, it } from 'vitest';

import { FIXTURE_TYPED_PRICES } from '@overture-os/contracts/testing';

import { testTranslator } from '../test-support';

import {
  accountRules,
  fieldErrorText,
  fileSettingsRules,
  modelRules,
  quotaRules,
  quotaUsdOf,
  runningAgentsSettingsRules,
  selfLearningSettingsRules,
  serverRules,
  signInSettingsRules,
  toolResultSettingsRules,
  type FieldRuleKey,
  type ModelValues,
  type SelfLearningSettingsValues,
} from './form-rules';

const t = testTranslator('errors');

/** A rule's result as the form shows it: each field's key read as its English text; other values as they are. */
const shown = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(shown);
  if (value === null || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value).map(([field, key]) => [
      field,
      fieldErrorText(t, key as FieldRuleKey),
    ]),
  );
};

const account = { login: 'anna', name: 'Anna', email: 'anna@example.com' };

const settings = {
  publicUrl: 'https://overture-os.example',
  idleHours: '8',
  absoluteHours: '24',
};

const oauthServer = {
  name: 'sentry-prod',
  url: 'https://mcp.sentry.dev/mcp',
  mode: 'oauth',
  sharedToken: '',
  token: '',
  oauthClientId: '',
  oauthClientSecret: '',
  note: '',
} as const;

const model: ModelValues = {
  provider: 'anthropic',
  purpose: 'chat',
  modelName: 'claude-haiku-4-5',
  name: 'Claude Haiku 4.5',
  prices: FIXTURE_TYPED_PRICES,
  longContext: null,
  dimensions: '',
  description: '',
  toolCalling: true,
  vision: false,
  pdfInput: false,
  reasoningLevels: [],
  contextWindowTokens: '',
  maxOutputTokens: '',
};

const PASSWORD = 'Password — 12 to 256 characters';
const QUOTA = 'Quota — $0.01 to $1,000,000, at most two decimal places';

const SERVER_URL = 'Enter an address that starts with https://';

const API_KEY = 'Key — 8 to 512 characters';

const tools = {
  storeFromChars: '50000',
  previewChars: '2000',
  readMaxTokens: '25000',
};

const PER_USER = 'Enter a whole number: 0 or more';
const MAX_FILE_MB = 'Enter a whole number from 1 to 25';

const selfLearningWith = (
  change: Partial<SelfLearningSettingsValues>,
): unknown =>
  selfLearningSettingsRules({
    memoryIndexTokens: '2000',
    trainingCapUsd: '2',
    nightlyReview: false,
    trainingAttempts: '3',
    trainingPastTasks: '5',
    qualityThreshold: '3',
    qualityDrop: '0.25',
    vectorStore: 'postgres',
    qdrantUrl: '',
    qdrantApiKey: undefined,
    ...change,
  });

const PREVIEW_BELOW =
  'The preview must be shorter than the length at which a result is replaced with a link';

describe('panel form rules', () => {
  it.each<[string, () => unknown, unknown]>([
    [
      'a password of 11 characters',
      () => accountRules({ ...account, password: 'a'.repeat(11) }),
      { password: PASSWORD },
    ],
    [
      'a password of 12 characters',
      () => accountRules({ ...account, password: 'a'.repeat(12) }),
      {},
    ],
    [
      'total «4» below idle «8»',
      () => signInSettingsRules({ ...settings, absoluteHours: '4' }),
      {
        absoluteHours:
          "The total limit can't be shorter than the inactivity limit",
      },
    ],
    ['quota «0,009»', () => quotaRules({ quota: '0,009' }), { quota: QUOTA }],
    [
      'quota «1 000 000»',
      () => [quotaRules({ quota: '1 000 000' }), quotaUsdOf('1 000 000')],
      [{}, 1_000_000],
    ],
    [
      'server address http://example.com',
      () => serverRules({ ...oauthServer, url: 'http://example.com' }),
      { url: SERVER_URL },
    ],
    [
      'server address http://localhost:4100/x passes: plain http only for localhost',
      () => serverRules({ ...oauthServer, url: 'http://localhost:4100/x' }),
      {},
    ],
    [
      'a shared server without a token',
      () => serverRules({ ...oauthServer, mode: 'shared', sharedToken: '' }),
      {
        sharedToken: 'Enter a token — up to 4096 characters',
      },
    ],
    // the admin's own token is required in the `token` mode.
    [
      'a personal-token server without the admin token',
      () => serverRules({ ...oauthServer, mode: 'token', token: '' }),
      {
        token: 'Enter a token — up to 4096 characters',
      },
    ],
    [
      'an oauth server with a client secret and no client id',
      () => serverRules({ ...oauthServer, oauthClientSecret: 's' }),
      {
        oauthClientId:
          "Enter the Client ID: a Client Secret doesn't work without it",
      },
    ],
    [
      'a model without a provider',
      () => modelRules({ ...model, provider: null }),
      { provider: 'Choose a provider' },
    ],
    [
      'price «-1»',
      () =>
        modelRules({
          ...model,
          prices: { ...FIXTURE_TYPED_PRICES, outputUsdPerMTok: '-1' },
        }),
      {
        outputUsdPerMTok: 'Enter a price — a number from 0',
      },
    ],
    [
      'tool result preview «2000» equal to the threshold «2000»',
      () => toolResultSettingsRules({ ...tools, storeFromChars: '2000' }),
      { previewChars: PREVIEW_BELOW },
    ],
    // a whole number from 0 (no limit) up
    [
      'running agents per user «-1»',
      () => runningAgentsSettingsRules({ perUser: '-1' }),
      { perUser: PER_USER },
    ],
    [
      'running agents per user «0»',
      () => runningAgentsSettingsRules({ perUser: '0' }),
      {},
    ],
    // a whole number from 1 to 25 (the web proxy's body limit is 30 MB)
    ...['', '26'].map((maxFileMb): [string, () => unknown, unknown] => [
      `largest file size «${maxFileMb}»`,
      () => fileSettingsRules({ maxFileMb }),
      { maxFileMb: MAX_FILE_MB },
    ]),
    [
      'largest file size «25»',
      () => fileSettingsRules({ maxFileMb: '25' }),
      {},
    ],
    [
      'Qdrant address «qdrant.corp:6333» and a key of 7 characters',
      () =>
        selfLearningWith({
          vectorStore: 'qdrant',
          qdrantUrl: 'qdrant.corp:6333',
          qdrantApiKey: 'k'.repeat(7),
        }),
      {
        qdrantUrl: 'Enter a full address, for example http://qdrant.corp:6333',
        qdrantApiKey: API_KEY,
      },
    ],
    [
      'Qdrant with a full address and an empty key replacement',
      () =>
        selfLearningWith({
          vectorStore: 'qdrant',
          qdrantUrl: 'http://qdrant.corp:6333',
          qdrantApiKey: '',
        }),
      {},
    ],
  ])('%s', (_name, actual, expected) => {
    expect(shown(actual())).toEqual(expected);
  });
});
