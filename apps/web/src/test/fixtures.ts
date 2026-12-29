import {
  AdminUserDetailSchema,
  AdminUserPageSchema,
  AdminUserSummarySchema,
  AppearanceSettingsSchema,
  CopyResultSchema,
  DeepAgentRunViewSchema,
  GrantSchema,
  McpServerSummarySchema,
  McpServerViewSchema,
  MEMORY_INDEX_TOKENS_DEFAULT,
  TRAINING_CAP_USD_DEFAULT,
  ModelDefaultsSchema,
  RunOriginSchema,
  ProviderSummarySchema,
  ProviderViewSchema,
  RecordDetailSchema,
  RoleDetailSchema,
  RoleSummarySchema,
  FileSettingsSchema,
  RunningAgentsSettingsSchema,
  SelfLearningSettingsSchema,
  SignInSettingsSchema,
  TOOL_RESULT_PREVIEW_CHARS_DEFAULT,
  TOOL_RESULT_READ_MAX_TOKENS_DEFAULT,
  TOOL_RESULT_STORE_FROM_CHARS_DEFAULT,
  ToolResultSettingsSchema,
  type AdminUserDetail,
  type AdminUserPage,
  type AdminUserSummary,
  type AgentContent,
  type AppearanceSettings,
  type MyModel,
  type ConversationView,
  type CopyResult,
  type DeepAgentContent,
  type DeepAgentRunView,
  type Grant,
  type McpServerSummary,
  type McpServerView,
  type McpToolView,
  type ModelDefaults,
  type ProviderOptionsView,
  type ProviderSummary,
  type ProviderView,
  type RecordDetail,
  type RecordSummary,
  type RoleDetail,
  type RoleSummary,
  type RunOrigin,
  type SessionTaskView,
  SessionTaskViewSchema,
  type DelegationView,
  DelegationViewSchema,
  type FileSettings,
  type RunningAgentsSettings,
  type SelfLearningSettings,
  type SignInSettings,
  type ThreadSummary,
  type ToolResultSettings,
} from '@overture-os/contracts';
import {
  FIXTURE_TIME,
  agentContent,
  fixtureId,
  historyEntry,
  conversationView,
  deepAgentContent,
  recordSummary,
} from '@overture-os/contracts/testing';

/** The id of the deep agent record `research` «Research» the deep agent fixtures start from. */
const DEEP_AGENT_RECORD_ID = '0b9a4b8e-6c1e-4f43-9a52-3f0d1c2e5a71';
/** Its name: what a brief's `deepAgent` names it by. */
export const DEEP_AGENT_NAME = 'Research';

/** The origin of a deep agent's run: the system deep agent «Research», version 1. */
export function deepAgentOrigin(): RunOrigin {
  return RunOriginSchema.parse({
    recordId: DEEP_AGENT_RECORD_ID,
    kind: 'deep_agent',
    version: 1,
    name: DEEP_AGENT_NAME,
    author: null,
    builtinKey: 'research',
    subagent: null,
  });
}

/**
 * GET /threads/:id/history of an idle conversation whose turns alternate from the user: the first
 * text is the task, then the root's answer, then a message, and so on (seq 1, 2, …).
 */
export function conversationWithTurns(
  thread: ThreadSummary,
  texts: readonly string[],
): ConversationView {
  return conversationView({
    thread,
    entries: texts.map((text, index) =>
      historyEntry({
        kind:
          index === 0
            ? 'task'
            : index % 2 === 1
              ? 'model_answer'
              : 'user_message',
        seq: index + 1,
        content: { text },
      }),
    ),
  });
}

// ---------------------------------------------------------------------------------------------------
// Admin panel fixtures: each one passes its `@overture-os/contracts` schema.

/** Public address of the API in the panel fixtures (sign-in settings, provider return addresses). */
const FIXTURE_PUBLIC_URL = 'https://overture-os.corp.example';

/** Row of GET /api/admin/users: an active provider-only account without roles. */
export function adminUserSummary(
  overrides: Partial<AdminUserSummary> & Pick<AdminUserSummary, 'id'>,
): AdminUserSummary {
  return AdminUserSummarySchema.parse({
    email: 'anya@corp.example',
    name: 'Anna Smith',
    login: null,
    status: 'active',
    lastSignInAt: FIXTURE_TIME,
    roles: [],
    ...overrides,
  });
}

/** Body of GET /api/admin/users. */
export function adminUserPage(
  users: AdminUserSummary[],
  nextCursor: string | null = null,
): AdminUserPage {
  return AdminUserPageSchema.parse({ users, nextCursor });
}

/** GET /api/admin/users/:id: no admin right by default. */
export function adminUserDetail(
  overrides: Partial<AdminUserDetail> & Pick<AdminUserDetail, 'id'>,
): AdminUserDetail {
  const { adminRight = { personal: false, roles: [] }, ...summary } = overrides;
  return AdminUserDetailSchema.parse({
    ...adminUserSummary(summary),
    adminRight,
  });
}

/** Row of GET /api/admin/roles: an ordinary role «SRE» without members. */
export function roleSummary(
  overrides: Partial<RoleSummary> & Pick<RoleSummary, 'id'>,
): RoleSummary {
  return RoleSummarySchema.parse({
    name: 'SRE',
    memberCount: 0,
    isAdmin: false,
    trainOwn: false,
    trainAny: false,
    managePlugins: false,
    builtinKind: null,
    ...overrides,
  });
}

/** GET /api/admin/roles/:id; `memberCount` follows `members` unless given. */
export function roleDetail(
  overrides: Partial<RoleDetail> & Pick<RoleDetail, 'id'>,
): RoleDetail {
  const { members = [], ...summary } = overrides;
  return RoleDetailSchema.parse({
    ...roleSummary({ memberCount: members.length, ...summary }),
    members,
  });
}

/** Row of GET /api/admin/grants: role «SRE» (`fixtureId(100)`) may use Claude Sonnet 4.5, no quota. */
export function grant(overrides: Partial<Grant> & Pick<Grant, 'id'>): Grant {
  return GrantSchema.parse({
    holder: { kind: 'role', id: fixtureId(100), name: 'SRE' },
    effect: 'allow',
    target: {
      kind: 'model',
      model: 'anthropic/claude-sonnet-4-5',
      modelName: 'Claude Sonnet 4.5',
    },
    quotaUsd: null,
    createdAt: FIXTURE_TIME,
    ...overrides,
  });
}

/** Row of GET /api/admin/providers: a disabled OIDC provider «Okta». */
export function providerSummary(
  overrides: Partial<ProviderSummary> & Pick<ProviderSummary, 'id'>,
): ProviderSummary {
  return ProviderSummarySchema.parse({
    type: 'oidc',
    name: 'Okta',
    enabled: false,
    ...overrides,
  });
}

/**
 * GET /api/admin/providers/:id: nothing filled in yet; `options` overrides merge into the empty settings, the return
 * address is built from the provider id as the API builds it.
 */
export function providerView(
  overrides: Partial<Omit<ProviderView, 'options'>> &
    Pick<ProviderView, 'id'> & { options?: Partial<ProviderOptionsView> },
): ProviderView {
  const { options, complete = false, providerData, ...summary } = overrides;
  return ProviderViewSchema.parse({
    ...providerSummary(summary),
    complete,
    options: {
      clientId: null,
      issuer: null,
      clientSecretSet: false,
      ...options,
    },
    providerData: providerData ?? {
      redirectUri: `${FIXTURE_PUBLIC_URL}/api/auth/oauth/${summary.id}/callback`,
      scopes: 'openid email profile',
    },
  });
}

/** GET /api/admin/settings/sign-in: the saved address and the default limits (8 h idle, 24 h total). */
export function signInSettings(
  overrides: Partial<SignInSettings> = {},
): SignInSettings {
  return SignInSettingsSchema.parse({
    publicUrl: FIXTURE_PUBLIC_URL,
    idleMinutes: 480,
    absoluteMinutes: 1440,
    updatedAt: null,
    ...overrides,
  });
}

/** Row of GET /api/admin/mcp-servers: an enabled personal-OAuth server without tools. */
export function mcpServerSummary(
  overrides: Partial<McpServerSummary> & Pick<McpServerSummary, 'name'>,
): McpServerSummary {
  return McpServerSummarySchema.parse({
    url: `https://${overrides.name}.example/mcp`,
    mode: 'oauth',
    status: 'enabled',
    toolCount: 0,
    ...overrides,
  });
}

/** Tools of a server view by default: one that reads and one that changes. */
const FIXTURE_TOOLS: McpToolView[] = [
  {
    name: 'list_issues',
    title: 'List issues',
    description: 'List tasks',
    readOnly: true,
    enabled: true,
    isNew: false,
    serverReadOnly: true,
    overridden: false,
  },
  {
    name: 'update_issue',
    title: 'Update issue',
    description: 'Updates a task',
    readOnly: false,
    enabled: true,
    isNew: false,
    serverReadOnly: false,
    overridden: false,
  },
];

/** GET /api/admin/mcp-servers/:name: `list_issues` (reads) and `update_issue` (changes); `toolCount` follows `tools`. */
export function mcpServerView(
  overrides: Partial<McpServerView> & Pick<McpServerView, 'name'>,
): McpServerView {
  const {
    tools = FIXTURE_TOOLS,
    sharedTokenSet = false,
    oauthClientId = null,
    oauthClientSecretSet = false,
    note = '',
    ...summary
  } = overrides;
  return McpServerViewSchema.parse({
    ...mcpServerSummary({ toolCount: tools.length, ...summary }),
    sharedTokenSet,
    oauthClientId,
    oauthClientSecretSet,
    note,
    tools,
  });
}

/** What a chat model added without capabilities shows in "My access" (model-catalogue `MyModel`). */
export const PLAIN_MY_MODEL = {
  reasoningLevels: [],
  vision: false,
  toolCalling: true,
  contextWindowTokens: null,
  description: null,
  main: false,
} satisfies Partial<MyModel>;

/** GET /api/admin/model-defaults: neither model chosen, never set. */
export function modelDefaults(
  overrides: Partial<ModelDefaults> = {},
): ModelDefaults {
  return ModelDefaultsSchema.parse({
    chatModel: null,
    embeddingModel: null,
    updatedAt: null,
    ...overrides,
  });
}

/** GET /api/admin/self-learning/settings: the defaults, never set. */
export function selfLearningSettings(): SelfLearningSettings {
  return SelfLearningSettingsSchema.parse({
    memoryIndexTokens: MEMORY_INDEX_TOKENS_DEFAULT,
    trainingCapUsd: TRAINING_CAP_USD_DEFAULT,
    nightlyReview: false,
    trainingAttempts: 3,
    trainingPastTasks: 5,
    qualityThreshold: 3,
    qualityDrop: 0.25,
    lastReviewStartedAt: null,
    updatedAt: null,
    vectorStore: { store: 'postgres', qdrant: null },
  });
}

/** GET /api/admin/settings/running-agents: the fresh install's four, never set (turn-context AC-06.5). */
export function runningAgentsSettings(): RunningAgentsSettings {
  return RunningAgentsSettingsSchema.parse({ perUser: 4, updatedAt: null });
}

/** GET /api/admin/files: the fresh install's 20 MB, never set (conversation-files AC-07.3). */
export function fileSettings(): FileSettings {
  return FileSettingsSchema.parse({ maxFileMb: 20, updatedAt: null });
}

/** GET /api/admin/appearance/settings: «Graphite», never set. */
export function appearanceSettings(): AppearanceSettings {
  return AppearanceSettingsSchema.parse({ theme: 'graphite', updatedAt: null });
}

/** GET /api/admin/tool-results/settings: the defaults, never set. */
export function toolResultSettings(
  overrides: Partial<ToolResultSettings> = {},
): ToolResultSettings {
  return ToolResultSettingsSchema.parse({
    storeFromChars: TOOL_RESULT_STORE_FROM_CHARS_DEFAULT,
    previewChars: TOOL_RESULT_PREVIEW_CHARS_DEFAULT,
    readMaxTokens: TOOL_RESULT_READ_MAX_TOKENS_DEFAULT,
    updatedAt: null,
    ...overrides,
  });
}

// ---------------------------------------------------------------------------------------------------
// Library fixtures (custom-agents): each one passes its `@overture-os/contracts` schema; ids are UUIDs.

/** GET /api/library/:id: the summary fields of `recordSummary` with the content of its kind. */
export function recordDetail(
  overrides: Partial<RecordSummary> &
    Pick<RecordSummary, 'id'> & { content?: AgentContent | DeepAgentContent },
): RecordDetail {
  const { content, ...summary } = overrides;
  const row = recordSummary(summary);
  return RecordDetailSchema.parse({
    ...row,
    connectedSkills: [],
    content:
      content ??
      (row.kind === 'deep_agent' ? deepAgentContent() : agentContent()),
  });
}

/** POST /api/library/:id/copy: a copy `fixtureId(201)` with nothing dropped or replaced. */
export function copyResult(overrides: Partial<CopyResult> = {}): CopyResult {
  return CopyResultSchema.parse({
    record: recordDetail({ id: fixtureId(201) }),
    removedServers: [],
    replacedModels: [],
    removedAgents: [],
    removedSkills: [],
    ...overrides,
  });
}

/** One task of a session's list (`GET /api/agents/:agentId/tasks`): pending unless overridden. */
export function sessionTask(
  overrides: Partial<SessionTaskView> & Pick<SessionTaskView, 'id' | 'subject'>,
): SessionTaskView {
  return SessionTaskViewSchema.parse({
    description: `Task description ${overrides.id}`,
    progressLabel: null,
    status: 'pending',
    ...overrides,
  });
}

/** One delegation of a deep agent (`GET /api/agents/:agentId/tasks`): running unless overridden. */
export function delegation(
  overrides: Partial<DelegationView> &
    Pick<DelegationView, 'agentId' | 'subagent' | 'item'>,
): DelegationView {
  return DelegationViewSchema.parse({
    status: 'running',
    answer: null,
    reason: null,
    ...overrides,
  });
}

/** GET /agents/:id/run of the deep agent «Research». */
export function deepAgentRunView(
  overrides: Partial<DeepAgentRunView> = {},
): DeepAgentRunView {
  return DeepAgentRunViewSchema.parse({
    origin: deepAgentOrigin(),
    brief: {
      question: 'Why are payments failing?',
      boundaries: '',
      result: '',
    },
    ...overrides,
  });
}

export type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
};

/** A promise settled from the outside: an MSW handler awaits `promise` to hold its response until the test releases it. */
export function deferred<T = void>(): Deferred<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  return { promise, resolve, reject };
}
