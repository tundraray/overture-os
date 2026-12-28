import {
  AgentPageViewSchema,
  AgentViewSchema,
  ConversationMatchSchema,
  HistoryEntrySchema,
  type AgentPageView,
  type AgentView,
  type ConversationMatch,
  type HistoryEntry,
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
    ...overrides,
  });
}

/** FIXTURE_TIME shifted by `seconds`: ISO strings that keep the order of the entries they stamp. */
export function fixtureTime(seconds: number): string {
  return new Date(Date.parse(FIXTURE_TIME) + seconds * 1000).toISOString();
}

export const FIXTURE_MODEL = 'claude-haiku-4-5';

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
    schedule: null,
    sentAt: null,
    files: [],
    mentions: [],
  },
  user_message: {
    text: 'Message',
    tools: [],
    schedule: null,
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
    ...rest,
  });
}
