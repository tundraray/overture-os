import {
  AgentContentSchema,
  AgentNodeSchema,
  AgentPageViewSchema,
  AGENTS_TOOL_CONFIRMATION,
  AgentViewSchema,
  BackgroundScriptSchema,
  CatalogModelSchema,
  ConfirmationSchema,
  ConversationMatchSchema,
  ConversationSearchResponseSchema,
  ConversationViewSchema,
  CurrentUserSchema,
  DeepAgentContentSchema,
  HistoryEntrySchema,
  LIBRARY_RECORD_CONFIRMATION,
  LibraryRecordCardSchema,
  modelProvider,
  ModelProviderViewSchema,
  PendingMessageSchema,
  RecordSummarySchema,
  ThreadListResponseSchema,
  ThreadSummarySchema,
  type AgentContent,
  type AgentNode,
  type AgentPageView,
  type AgentView,
  type BackgroundScript,
  type CatalogModel,
  type Confirmation,
  type ConversationMatch,
  type ConversationSearchResponse,
  type ConversationView,
  type CurrentUser,
  type DeepAgentContent,
  type FileSummary,
  type HistoryEntry,
  type LibraryRecordCard,
  type McpConnection,
  type ModelPrice,
  type ModelProviderView,
  type MyModel,
  type PendingMessage,
  type RecordSummary,
  type ThreadListResponse,
  type ThreadSummary,
} from './index';

// Each fixture passes its schema; times derive from FIXTURE_TIME.

export const FIXTURE_TIME = '2026-10-28T10:00:00.000Z';

/**
 * A match of GET /api/search: by default a message match in the user's own conversation; validated by
 * ConversationMatchSchema.
 */
export function conversationMatch(
  overrides: Partial<ConversationMatch> & Pick<ConversationMatch, 'threadId'>,
): ConversationMatch {
  return ConversationMatchSchema.parse({
    title: 'Conversation',
    at: FIXTURE_TIME,
    place: 'message',
    agent: null,
    tool: null,
    seq: 1,
    callId: null,
    titleMarks: [],
    snippet: {
      text: 'check payment-service',
      marks: [{ start: 6, end: 21 }],
    },
    archivedAt: null,
    projectId: null,
    ...overrides,
  });
}

/** FIXTURE_TIME shifted by `seconds`: ISO strings that keep the order of the entries they stamp. */
export function fixtureTime(seconds: number): string {
  return new Date(Date.parse(FIXTURE_TIME) + seconds * 1000).toISOString();
}

/** Body of GET /api/auth/me: a user with a local password, not an administrator. */
export function currentUser(overrides: Partial<CurrentUser> = {}): CurrentUser {
  return CurrentUserSchema.parse({
    id: '00000000-0000-4000-8000-000000000001',
    email: 'anya@corp.example',
    name: 'Anna Smith',
    isAdmin: false,
    hasPassword: true,
    language: null,
    trainOwn: false,
    trainingCapUsd: 2,
    managePlugins: false,
    notificationLevel: 'all',
    theme: null,
    organizationTheme: 'graphite',
    timeZone: null,
    maxFileMb: 20,
    // Far later than any "What's new" entry or the tour's release: the shell shows no dot and opens no tour.
    createdAt: '2100-01-01T00:00:00.000Z',
    newsSeenId: null,
    tourDone: true,
    assistant: {
      threadId: '00000000-0000-4000-8000-0000000000a5',
      name: null,
    },
    ...overrides,
  });
}

const FIXTURE_MODEL = 'claude-haiku-4-5';
/** The model of a library record, by its full id. */
const FIXTURE_RECORD_MODEL = 'anthropic/claude-haiku-4-5';

/** An agent as the API returns it: a working child of the root `root` in thread `t1`. */
export function agentView(
  overrides: Partial<AgentView> & Pick<AgentView, 'agentId'>,
): AgentView {
  return AgentViewSchema.parse({
    parentId: 'root',
    rootId: 'root',
    depth: 1,
    name: 'researcher',
    origin: null,
    firstRun: false,
    description: 'Agent',
    model: FIXTURE_MODEL,
    status: 'working',
    failureReason: null,
    waitReason: null,
    forkedFrom: null,
    createdAt: FIXTURE_TIME,
    finishedAt: null,
    ...overrides,
  });
}

type FixtureEntryKind =
  | 'task'
  | 'user_message'
  | 'agent_message'
  | 'child_report'
  | 'model_answer'
  | 'tool_result'
  | 'event';

type EntryContent<K extends FixtureEntryKind> = Extract<
  HistoryEntry,
  { kind: K }
>['content'];

const ENTRY_CONTENT: { [K in FixtureEntryKind]: EntryContent<K> } = {
  task: {
    text: 'Task',
    tools: [],
    sentAt: null,
    files: [],
    mentions: [],
  },
  user_message: {
    text: 'Message',
    tools: [],
    sentAt: null,
    files: [],
    mentions: [],
  },
  agent_message: { text: 'Agent message', agentId: 'a1' },
  child_report: {
    agentId: 'a1',
    description: 'Agent',
    status: 'completed',
    reason: null,
    text: 'Report',
    document: null,
    toolCalls: 0,
    durationMs: 1000,
  },
  model_answer: {
    text: 'Reply',
    toolCalls: [],
    reasoning: null,
    generationId: 'generation-1',
    firstTokenAt: null,
  },
  tool_result: {
    callId: 'c1',
    tool: 'search',
    server: 'logs',
    args: { query: 'errors' },
    outcome: 'success',
    refusalReason: null,
    refusalDetail: null,
    text: 'Result',
    startedAt: FIXTURE_TIME,
    finishedAt: fixtureTime(1),
    file: null,
    sources: [],
  },
  event: { event: 'interrupted', reason: null, model: null },
};

/** A history entry of `kind` at `seq`, stamped `seq` seconds after FIXTURE_TIME; `content` overrides the defaults. */
export function historyEntry<K extends FixtureEntryKind>({
  kind,
  seq,
  content,
}: {
  kind: K;
  seq: number;
  content?: Partial<EntryContent<K>>;
}): HistoryEntry {
  return HistoryEntrySchema.parse({
    seq,
    kind,
    createdAt: fixtureTime(seq),
    content: { ...ENTRY_CONTENT[kind], ...content },
  });
}

/** GET /agents/:id/history of agent `a1` (a child of the root) in conversation `t1`. */
export function agentPageView(
  overrides: Partial<Omit<AgentPageView, 'agent'>> & {
    agent?: Partial<AgentPageView['agent']>;
  } = {},
): AgentPageView {
  const { agent, ...rest } = overrides;
  return AgentPageViewSchema.parse({
    agent: {
      ...agentView({ agentId: 'a1' }),
      threadId: 't1',
      ...agent,
    },
    entries: [],
    nextAfterSeq: null,
    hasOlder: false,
    pending: [],
    decisions: [],
    children: [],
    scripts: [],
    training: null,
    cli: null,
    delayed: [],
    ...rest,
  });
}

/** A thread as GET /api/threads returns it; validated by ThreadSummarySchema. */
export function threadSummary(
  overrides: Partial<ThreadSummary> & Pick<ThreadSummary, 'id'>,
): ThreadSummary {
  return ThreadSummarySchema.parse({
    title: 'Conversation',
    createdAt: FIXTURE_TIME,
    updatedAt: FIXTURE_TIME,
    forkable: true,
    forkedFrom: null,
    forkCount: 0,
    notificationLevel: null,
    pinned: false,
    sectionId: null,
    archivedAt: null,
    executor: null,
    ...overrides,
  });
}

/**
 * GET /threads/:id/history of an idle conversation `t1` with root `root` and nothing read yet. The user has seen
 * every entry (no «New» divider) unless `seenThroughSeq` says otherwise.
 */
export function conversationView(
  overrides: Partial<ConversationView> = {},
): ConversationView {
  return ConversationViewSchema.parse({
    thread: threadSummary({ id: 't1' }),
    projectId: null,
    chat: {
      status: 'idle',
      failureReason: null,
      rootAgentId: 'root',
      model: FIXTURE_MODEL,
      reasoning: 'off',
      retryable: false,
      compactable: false,
      waitReason: null,
      contextTokens: null,
      compactionThreshold: 180_000,
      cli: null,
      costUsd: 0,
    },
    entries: [],
    nextAfterSeq: null,
    hasOlder: false,
    pending: [],
    decisions: [],
    agents: [],
    scripts: [],
    focus: null,
    training: null,
    seenThroughSeq: Math.max(
      0,
      ...(overrides.entries ?? []).map((entry) => entry.seq),
    ),
    trackerTask: null,
    trackerTasks: [],
    unavailableMentions: [],
    starredSeqs: [],
    delayed: [],
    grantedTools: [],
    ...overrides,
  });
}

/** A UUID the contracts accept, distinct per `n`: `fixtureId(2)` = '00000000-0000-4000-8000-000000000002'. */
export function fixtureId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/** Body of GET /api/search; validated by ConversationSearchResponseSchema. */
export function searchResponse(
  matches: ConversationMatch[],
  nextCursor: string | null = null,
): ConversationSearchResponse {
  return ConversationSearchResponseSchema.parse({ matches, nextCursor });
}

/** The fields of a card of any kind a test sets; the schema checks the card they make. */
export type CardOverrides = { readonly decisionId: string } & {
  readonly [Key in KeysOf<Confirmation>]?: unknown;
};

/** The keys of every kind of a union, not only those all kinds share. */
type KeysOf<Union> = Union extends unknown ? keyof Union : never;

/** An open tool confirmation of agent `a1`. */
export function confirmation(overrides: CardOverrides): Confirmation {
  return ConfirmationSchema.parse({
    agentId: 'a1',
    callId: 'c1',
    description: 'Agent',
    origin: null,
    kind: AGENTS_TOOL_CONFIRMATION,
    tool: 'create_ticket',
    server: 'backoffice',
    args: { title: 'Ticket' },
    content: { title: 'Ticket' },
    status: 'open',
    resolution: null,
    createdAt: FIXTURE_TIME,
    resolvedAt: null,
    ...overrides,
  });
}

/** What a chat model added without capabilities shows in "My access". */
export const PLAIN_MY_MODEL = {
  reasoningLevels: [],
  vision: false,
  toolCalling: true,
  contextWindowTokens: null,
  description: null,
  main: false,
} satisfies Partial<MyModel>;

/** Row of GET /api/admin/models: a chat model with one price, no long-context rates. */
export function catalogModel(
  overrides: Partial<CatalogModel> & Pick<CatalogModel, 'id'>,
): CatalogModel {
  return CatalogModelSchema.parse({
    name: 'Claude Sonnet 4.5',
    purpose: 'chat',
    reasoningLevels: [],
    vision: false,
    contextWindowTokens: null,
    maxOutputTokens: null,
    toolCalling: true,
    pdfInput: false,
    description: null,
    main: false,
    enabled: true,
    provider: modelProvider(overrides.id),
    prices: {
      inputUsdPerMTok: 3,
      outputUsdPerMTok: 15,
      cacheWriteUsdPerMTok: 3.75,
      cacheReadUsdPerMTok: 0.3,
    },
    longContext: null,
    ...overrides,
  });
}

/** Row of GET /api/admin/model-providers: `anthropic`, enabled, key set, ready, no catalogue models. */
export function modelProviderView(
  overrides: Partial<ModelProviderView> = {},
): ModelProviderView {
  return ModelProviderViewSchema.parse({
    servesEmbeddings: (overrides.kind ?? 'anthropic') !== 'anthropic',
    name: 'anthropic',
    kind: 'anthropic',
    baseUrl: null,
    enabled: true,
    apiKeySet: true,
    apiKeyLast4: 'x7Qa',
    keyRequired: true,
    state: 'ready',
    catalogModels: 0,
    ...overrides,
  });
}

/**
 * Body of GET /api/threads; validated by ThreadListResponseSchema. A thread without `state` is read and idle, without
 * `answered` not answered yet, without `titleSetByHand` titled by the model, without `projectId` outside projects.
 */
export function threadList(
  threads: (ThreadSummary &
    Partial<
      Pick<
        ThreadListResponse['threads'][number],
        'state' | 'stateAt' | 'answered' | 'titleSetByHand' | 'projectId'
      >
    >)[],
  nextCursor: string | null = null,
): ThreadListResponse {
  return ThreadListResponseSchema.parse({
    threads: threads.map((thread) => ({
      state: null,
      stateAt: null,
      answered: false,
      titleSetByHand: false,
      projectId: null,
      ...thread,
    })),
    pinned: [],
    sections: [],
    nextCursor,
    counts: null,
    assistant: null,
  });
}

/** An agent with its subtree; no children by default. */
export function agentNode(
  overrides: Partial<AgentNode> & Pick<AgentNode, 'agentId'>,
): AgentNode {
  const { children = [], ...view } = overrides;
  return AgentNodeSchema.parse({ ...agentView(view), children });
}

/** A queued message: from the user by default. */
export function pendingMessage(
  overrides: Partial<PendingMessage> & Pick<PendingMessage, 'messageId'>,
): PendingMessage {
  return PendingMessageSchema.parse({
    source: 'user',
    text: 'Queued message',
    files: [],
    mentions: [],
    createdAt: FIXTURE_TIME,
    ...overrides,
  });
}

/**
 * An open record card of the chat: the conversation's root `root` asks to
 * `{action}_record`; the arguments are the record's id and the definition after the change, as the model wrote them.
 */
export function recordConfirmation(
  card: LibraryRecordCard,
  overrides: CardOverrides,
): Confirmation {
  const content = LibraryRecordCardSchema.parse(card);

  const recordId =
    content.action === 'create' ? {} : { recordId: content.recordId };

  return confirmation({
    agentId: 'root',
    description: 'Chat',
    kind: LIBRARY_RECORD_CONFIRMATION,
    tool: `${content.action}_record`,
    server: null,
    args: {
      ...recordId,
      ...(content.next === null ? {} : { kind: content.kind, ...content.next }),
    },
    content,
    ...overrides,
  });
}

/** A background script; it runs unless `state` and an end say otherwise. */
export function backgroundScript(
  overrides: Partial<BackgroundScript>,
): BackgroundScript {
  return BackgroundScriptSchema.parse({
    id: 'script-1',
    callId: 'c1',
    title: 'Counting 5xx errors by service',
    script: null,
    startedAt: fixtureTime(1),
    state: 'running',
    ...overrides,
  });
}

/** Content of an agent record: one system, no agents to start, no tools. */
export function agentContent(
  overrides: Partial<AgentContent> = {},
): AgentContent {
  return AgentContentSchema.parse({
    prompt: 'Find the causes of the errors in the logs and list them.',
    servers: ['logs'],
    model: FIXTURE_RECORD_MODEL,
    maxTurns: 20,
    agents: [],
    tools: [],
    ...overrides,
  });
}

/** Content of a deep agent record: one subagent «Analyst»; the deep agent writes the answer itself. */
export function deepAgentContent(
  overrides: Partial<DeepAgentContent> = {},
): DeepAgentContent {
  return DeepAgentContentSchema.parse({
    prompt: 'Review the errors as a team and write a summary.',
    servers: [],
    model: FIXTURE_RECORD_MODEL,
    maxTurns: 30,
    subagents: [
      {
        name: 'Analyst',
        description: 'Looks for the causes of errors',
        prompt: 'Find the causes of the errors.',
        servers: ['logs'],
        model: FIXTURE_RECORD_MODEL,
        maxTurns: 20,
        maxRuns: 3,
      },
    ],
    finalSubagent: null,
    ...overrides,
  });
}

/** Row of GET /api/library: the viewer's own personal agent «Log review», version 1, editable and deletable. */
export function recordSummary(
  overrides: Partial<RecordSummary> & Pick<RecordSummary, 'id'>,
): RecordSummary {
  return RecordSummarySchema.parse({
    kind: 'agent',
    name: 'Log review',
    description: 'Looks for the causes of errors in the logs',
    version: 1,
    updatedAt: FIXTURE_TIME,
    offerInChat: false,
    builtinKey: null,
    mine: true,
    author: { id: fixtureId(1), name: 'Anna Smith', disabled: false },
    audience: { roles: [] },
    plugin: null,
    enabled: null,
    composition: null,
    missingRights: [],
    canEdit: true,
    canShare: false,
    canDelete: true,
    ...overrides,
  });
}

/** Prices of a cheap chat model, per million tokens. */
export const FIXTURE_PRICES = {
  inputUsdPerMTok: 1,
  outputUsdPerMTok: 5,
  cacheWriteUsdPerMTok: 1.25,
  cacheReadUsdPerMTok: 0.1,
};

/** `FIXTURE_PRICES` as a model's price with no long-context rates. */
export const FIXTURE_PRICE: ModelPrice = {
  prices: FIXTURE_PRICES,
  longContext: null,
};

/** `FIXTURE_PRICES` as typed into the model form, with either decimal mark. */
export const FIXTURE_TYPED_PRICES = {
  inputUsdPerMTok: '1',
  outputUsdPerMTok: '5',
  cacheWriteUsdPerMTok: '1,25',
  cacheReadUsdPerMTok: '0,1',
};

export const SENTRY_CONNECTION: McpConnection = {
  server: 'sentry',
  url: 'https://mcp.sentry.dev/mcp',
  mode: 'oauth',
  status: 'needs_auth',
};

export const JIRA_CONNECTION: McpConnection = {
  server: 'jira',
  url: 'https://jira.example.com/mcp',
  mode: 'oauth',
  status: 'connected',
  expiresAt: null,
  tasks: [],
};

export function fileSummary(id: string, name: string): FileSummary {
  return { id, name, mediaType: 'text/csv', kind: 'text', size: 10 };
}
