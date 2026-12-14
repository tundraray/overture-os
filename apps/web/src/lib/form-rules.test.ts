import { describe, expect, it } from 'vitest';
import { testFormatter, testTranslator } from '@/test/intl';
import {
  accountRules,
  fieldErrorText,
  hoursToMinutes,
  minutesToHours,
  modelProviderRules,
  modelRules,
  parseGroupedInteger,
  providerRules,
  quotaRules,
  quotaUsdOf,
  roleNameRules,
  fileSettingsRules,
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
const format = testFormatter();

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
const prices = {
  inputUsdPerMTok: '1',
  outputUsdPerMTok: '5',
  cacheWriteUsdPerMTok: '1,25',
  cacheReadUsdPerMTok: '0,1',
};
const model: ModelValues = {
  provider: 'anthropic',
  purpose: 'chat',
  modelName: 'claude-haiku-4-5',
  name: 'Claude Haiku 4.5',
  prices,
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
const embedding: ModelValues = {
  ...model,
  provider: 'google',
  purpose: 'embedding',
  modelName: 'gemini-embedding-001',
  prices: {
    inputUsdPerMTok: '0,15',
    outputUsdPerMTok: '',
    cacheWriteUsdPerMTok: '',
    cacheReadUsdPerMTok: '',
  },
  dimensions: '768',
};
const withThreshold = (aboveInputTokens: string): ModelValues => ({
  ...model,
  longContext: { aboveInputTokens, prices },
});
/** The window's rule and the number the dialog sends for it. */
const contextWindow = (contextWindowTokens: string): unknown => [
  modelRules({ ...model, contextWindowTokens }),
  parseGroupedInteger(contextWindowTokens),
];
const modelProvider = {
  name: 'local-2',
  baseUrl: 'http://vllm.corp:8000/v1',
  apiKey: '',
};

const PASSWORD = 'Password — 12 to 256 characters';
const IDLE = 'Enter 0.25 to 24 hours in steps of 0.25';
const QUOTA = 'Quota — $0.01 to $1,000,000, at most two decimal places';
const SERVER_NAME =
  'Name — 1 to 32 characters: lowercase Latin letters, digits and hyphens, e.g. sentry-prod';
const SERVER_URL = 'Enter an address that starts with https://';
const WINDOW = 'Window — a whole number greater than zero';
const THRESHOLD = 'Threshold — a whole number greater than zero';
const PROVIDER_NAME =
  'Name — up to 32 characters: lowercase Latin letters, digits and hyphens, not starting with a hyphen, e.g. local-2';
const API_KEY = 'Key — 8 to 512 characters';
const DIMENSIONS = 'Dimensions — a whole number greater than zero';
const tools = {
  storeFromChars: '50000',
  previewChars: '2000',
  readMaxTokens: '25000',
};
const STORE_FROM = 'Enter a whole number from 1000 to 1000000';
const PER_USER = 'Enter a whole number: 0 or more';
const MAX_FILE_MB = 'Enter a whole number from 1 to 25';

/** The file limit rule's outcome as one value: the parsed limit, or the field errors. */
const fileLimit = (maxFileMb: string): unknown => {
  const result = fileSettingsRules({ maxFileMb });
  return result.ok ? result.maxFileMb : result.errors;
};
const PREVIEW = 'Enter a whole number from 200 to 20000';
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
    ...change,
  });
const ATTEMPTS = 'Enter a whole number from 1 to 5';
const QUALITY = 'Enter a number from 0 to 4';
const PREVIEW_BELOW =
  'The preview must be shorter than the length at which a result is replaced with a link';

describe('panel form rules (DC-4, DC-7, DC-14, GR-01, AD-09, AD-11, AD-14, AD-16)', () => {
  it.each<[string, () => unknown, unknown]>([
    // DC-4, AD-16
    [
      'empty account fields',
      () =>
        accountRules({
          login: ' ',
          name: '',
          email: '',
          password: 'a'.repeat(12),
        }),
      {
        login: 'Enter a login',
        name: 'Enter a name',
        email: 'Enter an email',
      },
    ],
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
      'a password of 256 characters',
      () => accountRules({ ...account, password: 'a'.repeat(256) }),
      {},
    ],
    [
      'a password of 257 characters',
      () => accountRules({ ...account, password: 'a'.repeat(257) }),
      { password: PASSWORD },
    ],
    // DC-7, AD-14
    ['«0,25» hours as minutes', () => hoursToMinutes('0,25'), 15],
    ['480 minutes as hours', () => minutesToHours(format, 480), '8'],
    ['15 minutes as hours', () => minutesToHours(format, 15), '0.25'],
    [
      'idle «0,3» is off the step',
      () => signInSettingsRules({ ...settings, idleHours: '0,3' }),
      { idleHours: IDLE },
    ],
    [
      'idle «0,25» under a total of «24» passes',
      () => signInSettingsRules({ ...settings, idleHours: '0,25' }),
      {},
    ],
    [
      'idle «24,25» is above the bound',
      () =>
        signInSettingsRules({
          ...settings,
          idleHours: '24,25',
          absoluteHours: '720',
        }),
      {
        idleHours: IDLE,
      },
    ],
    [
      'total «4» below idle «8»',
      () => signInSettingsRules({ ...settings, absoluteHours: '4' }),
      {
        absoluteHours:
          "The total limit can't be shorter than the inactivity limit",
      },
    ],
    [
      'total «1,5» is not whole',
      () =>
        signInSettingsRules({
          ...settings,
          idleHours: '1',
          absoluteHours: '1,5',
        }),
      {
        absoluteHours: 'Enter a whole number from 1 to 720',
      },
    ],
    [
      'total «721» is above the bound',
      () => signInSettingsRules({ ...settings, absoluteHours: '721' }),
      {
        absoluteHours: 'Enter a whole number from 1 to 720',
      },
    ],
    [
      'a public address without a scheme',
      () =>
        signInSettingsRules({ ...settings, publicUrl: 'overture-os.example' }),
      {
        publicUrl: 'Enter a full address, e.g. https://overture-os.example',
      },
    ],
    // DC-14, GR-01
    [
      'an empty quota is no quota',
      () => [quotaRules({ quota: '' }), quotaUsdOf('')],
      [{}, null],
    ],
    ['quota «0,009»', () => quotaRules({ quota: '0,009' }), { quota: QUOTA }],
    [
      'quota «0,01»',
      () => [quotaRules({ quota: '0,01' }), quotaUsdOf('0,01')],
      [{}, 0.01],
    ],
    [
      'quota «0,29»',
      () => [quotaRules({ quota: '0,29' }), quotaUsdOf('0,29')],
      [{}, 0.29],
    ],
    [
      'quota «1 000 000»',
      () => [quotaRules({ quota: '1 000 000' }), quotaUsdOf('1 000 000')],
      [{}, 1_000_000],
    ],
    [
      'quota «1000000,01»',
      () => quotaRules({ quota: '1000000,01' }),
      { quota: QUOTA },
    ],
    ['quota «12,345»', () => quotaRules({ quota: '12,345' }), { quota: QUOTA }],
    // AD-09
    [
      'server name «Sentry»',
      () => serverRules({ ...oauthServer, name: 'Sentry' }),
      { name: SERVER_NAME },
    ],
    ['server name «sentry-prod»', () => serverRules(oauthServer), {}],
    [
      'a server name of 33 characters',
      () => serverRules({ ...oauthServer, name: 'a'.repeat(33) }),
      { name: SERVER_NAME },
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
    // personal-token AD-09: the admin's own token is required in the `token` mode.
    [
      'a personal-token server without the admin token',
      () => serverRules({ ...oauthServer, mode: 'token', token: '' }),
      {
        token: 'Enter a token — up to 4096 characters',
      },
    ],
    [
      'a shared token of 4097 characters',
      () =>
        serverRules({
          ...oauthServer,
          mode: 'shared',
          sharedToken: 't'.repeat(4097),
        }),
      {
        sharedToken: 'Enter a token — up to 4096 characters',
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
    // mcp-source-notes AC-01.3, DC-2: the bound without surrounding whitespace, the message names it
    [
      'a server note of 500 characters in whitespace',
      () => serverRules({ ...oauthServer, note: `  ${'n'.repeat(500)}  ` }),
      {},
    ],
    [
      'a server note of 501 characters',
      () => serverRules({ ...oauthServer, note: 'n'.repeat(501) }),
      { note: 'Note — up to 500 characters' },
    ],
    // model-providers DC-1, MC-4
    [
      'provider name «Google»',
      () => modelProviderRules({ ...modelProvider, name: 'Google' }),
      { name: PROVIDER_NAME },
    ],
    [
      'provider name «-x»',
      () => modelProviderRules({ ...modelProvider, name: '-x' }),
      { name: PROVIDER_NAME },
    ],
    [
      'a provider name of 33 characters',
      () => modelProviderRules({ ...modelProvider, name: 'a'.repeat(33) }),
      { name: PROVIDER_NAME },
    ],
    [
      'provider name «local-2», http address, no key',
      () => modelProviderRules(modelProvider),
      {},
    ],
    [
      'a key of 7 characters',
      () => modelProviderRules({ ...modelProvider, apiKey: 'k'.repeat(7) }),
      { apiKey: API_KEY },
    ],
    [
      'a key of 8 characters',
      () => modelProviderRules({ ...modelProvider, apiKey: 'k'.repeat(8) }),
      {},
    ],
    [
      'a key of 512 characters',
      () => modelProviderRules({ ...modelProvider, apiKey: 'k'.repeat(512) }),
      {},
    ],
    [
      'a key of 513 characters',
      () => modelProviderRules({ ...modelProvider, apiKey: 'k'.repeat(513) }),
      { apiKey: API_KEY },
    ],
    [
      'provider address «vllm.corp»',
      () => modelProviderRules({ ...modelProvider, baseUrl: 'vllm.corp' }),
      {
        baseUrl: 'Enter a full address, e.g. https://api.example.com/v1',
      },
    ],
    // model-providers DC-2, MC-7
    [
      'a model without a provider',
      () => modelRules({ ...model, provider: null }),
      { provider: 'Choose a provider' },
    ],
    [
      'a model name at the provider with a space',
      () => modelRules({ ...model, modelName: 'claude haiku' }),
      {
        modelName: 'Enter the model name',
      },
    ],
    [
      'an embedding model of dimensions «0»',
      () => modelRules({ ...embedding, dimensions: '0' }),
      { dimensions: DIMENSIONS },
    ],
    [
      'an embedding model of dimensions «1,5»',
      () => modelRules({ ...embedding, dimensions: '1,5' }),
      { dimensions: DIMENSIONS },
    ],
    // AD-11
    [
      'a model name of 81 characters',
      () => modelRules({ ...model, name: 'm'.repeat(81) }),
      {
        name: 'Name — 1 to 80 characters',
      },
    ],
    [
      'price «-1»',
      () =>
        modelRules({ ...model, prices: { ...prices, outputUsdPerMTok: '-1' } }),
      {
        outputUsdPerMTok: 'Enter a price — a number from 0',
      },
    ],
    [
      'price «0,5»',
      () =>
        modelRules({
          ...model,
          prices: { ...prices, outputUsdPerMTok: '0,5' },
        }),
      {},
    ],
    [
      'threshold «0»',
      () => modelRules(withThreshold('0')),
      { aboveInputTokens: THRESHOLD },
    ],
    [
      'threshold «1,5»',
      () => modelRules(withThreshold('1,5')),
      { aboveInputTokens: THRESHOLD },
    ],
    ['threshold «200000»', () => modelRules(withThreshold('200000')), {}],
    // context-window CW-01, AC-01.2: a whole number above zero, digits grouped by three with a space, comma or dot
    ['no context window', () => modelRules(model), {}],
    ...['200000', '200 000', '200,000', '200.000'].map(
      (text): [string, () => unknown, unknown] => [
        `context window «${text}»`,
        () => contextWindow(text),
        [{}, 200000],
      ],
    ),
    ...['0', '-5', '1.5', '200,00', '2,000,0', '200 000,000', 'abc'].map(
      (text): [string, () => unknown, unknown] => [
        `context window «${text}»`,
        () => contextWindow(text),
        [{ contextWindowTokens: WINDOW }, null],
      ],
    ),
    // model-catalogue AC-03.2, MC-4: the output limit is empty or a whole number above zero, grouped like the window
    [
      'output limit «64 000»',
      () => modelRules({ ...model, maxOutputTokens: '64 000' }),
      {},
    ],
    [
      'output limit «0»',
      () => modelRules({ ...model, maxOutputTokens: '0' }),
      { maxOutputTokens: 'Output limit — a whole number greater than zero' },
    ],
    // tool-result-reading R-5
    [
      'tool result threshold «999»',
      () =>
        toolResultSettingsRules({
          ...tools,
          storeFromChars: '999',
          previewChars: '200',
        }),
      { storeFromChars: STORE_FROM },
    ],
    [
      'tool result threshold «1000001»',
      () => toolResultSettingsRules({ ...tools, storeFromChars: '1000001' }),
      { storeFromChars: STORE_FROM },
    ],
    [
      'tool result threshold «50000,5»',
      () => toolResultSettingsRules({ ...tools, storeFromChars: '50000,5' }),
      { storeFromChars: STORE_FROM },
    ],
    [
      'tool result preview «2000» equal to the threshold «2000»',
      () => toolResultSettingsRules({ ...tools, storeFromChars: '2000' }),
      { previewChars: PREVIEW_BELOW },
    ],
    [
      'tool result preview «3000» above the threshold «2000»',
      () =>
        toolResultSettingsRules({
          ...tools,
          storeFromChars: '2000',
          previewChars: '3000',
        }),
      { previewChars: PREVIEW_BELOW },
    ],
    [
      'tool result preview «20001»',
      () => toolResultSettingsRules({ ...tools, previewChars: '20001' }),
      { previewChars: PREVIEW },
    ],
    [
      'tool result bounds «1000» / «200» / «2000»',
      () =>
        toolResultSettingsRules({
          storeFromChars: '1000',
          previewChars: '200',
          readMaxTokens: '2000',
        }),
      {},
    ],
    [
      'tool result bounds «1000000» / «20000» / «100000»',
      () =>
        toolResultSettingsRules({
          storeFromChars: '1000000',
          previewChars: '20000',
          readMaxTokens: '100000',
        }),
      {},
    ],
    // turn-context AC-12.2, MC-10: a whole number from 0 (no limit) up
    [
      'running agents per user «-1»',
      () => runningAgentsSettingsRules({ perUser: '-1' }),
      { perUser: PER_USER },
    ],
    [
      'running agents per user «1.5»',
      () => runningAgentsSettingsRules({ perUser: '1.5' }),
      { perUser: PER_USER },
    ],
    [
      'running agents per user «»',
      () => runningAgentsSettingsRules({ perUser: '' }),
      { perUser: PER_USER },
    ],
    [
      'running agents per user «0»',
      () => runningAgentsSettingsRules({ perUser: '0' }),
      {},
    ],
    [
      'running agents per user «6»',
      () => runningAgentsSettingsRules({ perUser: '6' }),
      {},
    ],
    // conversation-files DC-14, MC-11: a whole number from 1 to 25 (the web proxy's body limit is 30 MB)
    ...['0', '-1', '1.5', '', '26'].map(
      (maxFileMb): [string, () => unknown, unknown] => [
        `largest file size «${maxFileMb}»`,
        () => fileLimit(maxFileMb),
        { maxFileMb: MAX_FILE_MB },
      ],
    ),
    ['largest file size «1»', () => fileLimit('1'), 1],
    ['largest file size «25»', () => fileLimit('25'), 25],
    // Training settings: attempts 1–5, at least 3 past tasks, quality bounds 0–4 with a comma or a dot
    [
      'self-learning settings with 2 past tasks',
      () => selfLearningWith({ trainingPastTasks: '2' }),
      {
        trainingPastTasks:
          'At least 3: fewer tasks give a judgement you cannot trust',
      },
    ],
    [
      'self-learning settings with 0 attempts',
      () => selfLearningWith({ trainingAttempts: '0' }),
      { trainingAttempts: ATTEMPTS },
    ],
    [
      'self-learning settings with 6 attempts',
      () => selfLearningWith({ trainingAttempts: '6' }),
      { trainingAttempts: ATTEMPTS },
    ],
    [
      'self-learning settings with threshold «4,5»',
      () => selfLearningWith({ qualityThreshold: '4,5' }),
      { qualityThreshold: QUALITY },
    ],
    [
      'self-learning settings with threshold «4.5»',
      () => selfLearningWith({ qualityThreshold: '4.5' }),
      { qualityThreshold: QUALITY },
    ],
    [
      'self-learning settings with drop «0,25»',
      () => selfLearningWith({ qualityDrop: '0,25' }),
      {},
    ],
    // MC-26, MC-27
    [
      'an empty role name',
      () => roleNameRules({ name: '  ' }),
      { name: 'Enter a name' },
    ],
    [
      'a provider name of 61 characters',
      () => providerRules({ name: 'G'.repeat(61) }),
      {
        name: 'Name — 1 to 60 characters',
      },
    ],
    [
      'an issuer over http',
      () => providerRules({ name: 'Okta', issuer: 'http://login.example.com' }),
      {
        issuer: 'Enter a full address, e.g. https://overture-os.example',
      },
    ],
  ])('%s', (_name, actual, expected) => {
    expect(shown(actual())).toEqual(expected);
  });
});
