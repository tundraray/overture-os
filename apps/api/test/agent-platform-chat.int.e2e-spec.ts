import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createLatch,
  modelError,
  type ScriptedToolCall,
} from '@overture-os/agents/testing';
import {
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  LiveEventSchema,
  ThreadSummarySchema,
  type AgentNode,
  type ConversationView,
  type HistoryEntry,
  type LiveDelta,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';
import { fixtureCallsOf, holdCall } from '@overture-os/mcp-fixture';

import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import {
  chatApi,
  expectBody,
  expectError,
  type ChatApi,
  type Method,
} from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import { BUILTIN, pointBuiltinsAt } from './support/library';
import { BACKOFFICE_SERVER, LOGS_SERVER } from './support/mcp-servers';
import { createUser, seedSuperAdmin, type Session } from './support/session';
import { openStream, type SseEvent, type SseStream } from './support/sseClient';

/** Bound of one test; the rows and notes settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** The tools of the run's fixture servers (`createTestApp`) as the model names them. */
const GET_TRACE = `mcp__${LOGS_SERVER}__get_trace`;
const CREATE_INCIDENT_NOTE = `mcp__${BACKOFFICE_SERVER}__create_incident_note`;
/** The built-in records the chat starts: the conversation's root, the general agent and the research deep agent. */
const CHAT = BUILTIN.chat;
const GENERAL_PURPOSE = BUILTIN.generalPurpose;
const DEEP_RESEARCH = BUILTIN.deepResearch;

/** The origin of a research run's deep agent; its version is the record's at the start, left out. */
const DEEP_RESEARCH_ORIGIN = {
  recordId: DEEP_RESEARCH.id,
  kind: 'deep_agent',
  name: DEEP_RESEARCH.name,
  author: null,
  builtinKey: DEEP_RESEARCH.builtinKey,
  subagent: null,
} as const;

/** Subagents of the built-in research deep agent, which it gives work to by name with `task`. */
const PLAN_STEP = 'deep-research-plan';
const ANSWER_STEP = 'deep-research-answer';
const START_AGENT = 'start_agent';
const START_DEEP_AGENT = 'start_deep_agent';
/** `start_agent`'s agent name for a copy of the caller. */
const FORK = 'fork';
const DEFAULT_MODEL = runModel('claude-haiku-5-5');
/** The title every first message gets (the text script of `beforeAll`). */
const GENERATED_TITLE = 'Conversation title';

/** The `retry:` hint of the stream's first event (EventsController). */
const STREAM_RETRY_MS = 2000;

/** The users of the file, one per test row: created by the file's administrator after the boot. */
let INT1: Record<'a' | 'b' | 'e' | 'f', Session>;
let INT2: Record<'a' | 'b' | 'c', Session>;
let INT3: Record<'a' | 'b' | 'c', Session>;
let INT4: Record<'a' | 'b', Session>;
/** Anna allows a pair in her conversation, Boris answers her card. */
let UC9: Record<'anna' | 'boris', Session>;

/** `get_trace` arguments, one per held or plain read call of the file (the fixture counts calls per arguments). */
const TRACE_B = { traceId: 'b1'.repeat(16) };
const TRACE_INT2_B = { traceId: 'b2'.repeat(16) };
const TRACE_INT2_C = { traceId: 'c2'.repeat(16) };
const TRACE_INT4 = { traceId: 'a4'.repeat(16) };
const TRACE_INT3_C = { traceId: 'c3'.repeat(16) };
const TRACE_INT3_C_NEXT = { traceId: 'c4'.repeat(16) };
const TRACE_INT3_CONTROL = { traceId: 'c5'.repeat(16) };
const NOTE_B = { orderId: 'ORD-1001', text: 'INT-1 B: customer charged twice' };
const NOTE_INT2_A = { orderId: 'ORD-2001', text: 'INT-2 A: grandchild note' };
const NOTE_INT2_B = { orderId: 'ORD-2002', text: 'INT-2 B: helper note' };
const NOTE_INT4 = { orderId: 'ORD-4001', text: "INT-4: the owner's note" };

/** The notes of the allowed pair (two in the conversation, one in its fork) and the note of `run_code`. */
const NOTE_UC9_FIRST = { orderId: 'ORD-9101', text: 'UC-9: the first note' };
const NOTE_UC9_SECOND = { orderId: 'ORD-9102', text: 'UC-9: the second note' };
const NOTE_UC9_CODE = { orderId: 'ORD-9103', text: 'UC-9: a note by code' };
const NOTE_UC9_FORK = { orderId: 'ORD-9104', text: 'UC-9: the fork note' };

/** Names of the fixture's file latches: each holds one read call of the file until released. */
const FIXTURE_LATCHES = {
  int2b: 'int2-b',
  int2c: 'int2-c',
  int3c: 'int3-c',
  int4: 'int4-a',
} as const;

/** A history entry as one literal line: `<kind>: <text>`, an answer with its calls, a result with its outcome. */
function entryLine(entry: HistoryEntry): string {
  switch (entry.kind) {
    case 'task':
    case 'user_message':
    case 'agent_message':
    case 'notice':
      return `${entry.kind}: ${entry.content.text}`;
    case 'model_answer': {
      const calls = entry.content.toolCalls.map((call) =>
        call.server === null ? call.tool : `${call.server}/${call.tool}`,
      );

      return `model_answer: ${entry.content.text} [${calls.join(', ')}]`;
    }
    case 'action_call':
      return `action_call: ${entry.content.call.tool}`;
    case 'tool_result':
      return `tool_result: ${entry.content.tool} ${entry.content.outcome}`;
    case 'child_report':
      return `child_report: ${entry.content.description} ${entry.content.status}`;
    case 'event':
      return `event: ${entry.content.event}`;
    case 'compaction':
      return 'compaction';
  }
}

function linesOf(entries: readonly HistoryEntry[]): string[] {
  return entries.map(entryLine);
}

/** The parts the stream carried, of every kind, in arrival order (validated with the contract's `LiveEventSchema`). */
function deltasOf(events: readonly SseEvent[]): LiveDelta[] {
  return events.flatMap((event) => {
    if (event.type !== 'delta') return [];

    const parsed = LiveEventSchema.parse({
      type: event.type,
      data: event.data,
    });

    return parsed.type === 'delta' ? [parsed.data] : [];
  });
}

/** The answer's text parts the stream carried, in arrival order. */
function textDeltasOf(events: readonly SseEvent[]): LiveDelta[] {
  return deltasOf(events).filter((delta) => delta.kind === 'text');
}

/**
 * The conversation as the web builds it from live reads: each read asks for the entries after the last
 * one it holds and appends them; the view of the last read carries the decisions and the agent tree.
 */
interface LiveReader {
  readonly entries: HistoryEntry[];
  read(): Promise<ConversationView>;
}

function liveReader(api: ChatApi, threadId: string): LiveReader {
  const entries: HistoryEntry[] = [];
  return {
    entries,
    async read() {
      const view = await api.history(threadId, entries.at(-1)?.seq ?? 0);
      entries.push(...view.entries);
      return view;
    },
  };
}

/**
 * Takes the stream's `change` events one by one, re-reading the conversation in the handler of each, until
 * `done` holds: what the test then sees became visible through an event, not through polling.
 */
async function untilNoted(
  stream: SseStream,
  threadId: string,
  read: () => Promise<ConversationView>,
  done: (view: ConversationView) => boolean,
  what: string,
  timeoutMs = 30_000,
): Promise<{ view: ConversationView; note: SseEvent }> {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const note = await stream
      .next('change', Math.max(deadline - Date.now(), 1))
      .catch((error: unknown) => {
        throw new Error(
          `No change event made ${what} visible: ${String(error)}`,
        );
      });

    expect(isChangeOf(note, threadId)).toBe(true);
    const view = await read();
    if (done(view)) return { view, note };
  }
}

/** Waits until the chat of the conversation is free (`idle`) and the view satisfies `done`. */
function untilIdle(
  api: ChatApi,
  threadId: string,
  done: (view: ConversationView) => boolean,
  what: string,
): Promise<ConversationView> {
  return waitFor(
    () => api.history(threadId),
    (view) => view.chat.status === 'idle' && done(view),
    what,
  );
}

/** Whether the read call with these arguments has reached the fixture (and is held there when a rule holds it). */
function untilFixtureCall(
  args: Readonly<Record<string, unknown>>,
  callLog: string,
): Promise<unknown> {
  return waitFor(
    () => fixtureCallsOf(callLog, { tool: 'get_trace', args }),
    (calls) => calls.length === 1,
    `the get_trace call ${JSON.stringify(args)} on the fixture`,
  );
}

/** A `task` call of the research deep agent: one assignment to its subagent. */
function delegate(subagentType: string, description: string): ScriptedToolCall {
  return { tool: 'task', args: { subagentType, description } };
}

/** A subagent's one `task` entry: the question of the deep agent's brief as its labelled line, then the assignment. */
function subagentTask(question: string, description: string): string {
  return `Question: ${question}\n\n${description}`;
}

/** A `start_agent` call of a scripted answer: a record's name or {@link FORK}. */
function startAgent(
  description: string,
  prompt: string,
  agent: string = GENERAL_PURPOSE.name,
): ScriptedToolCall {
  return { tool: START_AGENT, args: { agent, description, prompt } };
}

/** `start_deep_agent` arguments for the research deep agent record; an edited decision sends them whole. */
function briefArgs(question: string): {
  deepAgent: string;
  question: string;
  boundaries: string;
  result: string;
} {
  return {
    deepAgent: DEEP_RESEARCH.name,
    question,
    boundaries: '',
    result: '',
  };
}

/** The deep agent's task: the brief as `start_deep_agent` writes it (question, boundaries, result). */
function briefTask(question: string): string {
  return JSON.stringify({ question, boundaries: '', result: '' });
}

/** An agent subtree as one literal line: `<description> [<children>]`. */
function nodeLine(node: AgentNode): string {
  return `${node.description} [${node.children.map(nodeLine).join(', ')}]`;
}

/** Every agent id of a subtree. */
function treeIds(nodes: readonly AgentNode[]): string[] {
  return nodes.flatMap((node) => [node.agentId, ...treeIds(node.children)]);
}

function agentNamed(
  nodes: readonly AgentNode[],
  description: string,
): AgentNode {
  const found = nodes.find((node) => node.description === description);
  if (found === undefined) {
    throw new Error(
      `No agent "${description}" among [${nodes.map((node) => node.description).join(', ')}]`,
    );
  }

  return found;
}

/** Whether a stream event is a `change` event of this thread. */
function isChangeOf(event: SseEvent, threadId: string): boolean {
  if (event.type !== 'change') return false;

  const parsed = LiveEventSchema.parse({ type: event.type, data: event.data });
  return parsed.type === 'change' && parsed.data.threadId === threadId;
}

/** One route of the API with the id in its path; the body, when given, is sent as JSON. */
interface RouteCall {
  readonly method: Method;
  readonly path: (id: string) => string;
  readonly body?: object;
}

/**
 * The route called with `foreignId` answers exactly as with an id that exists for nobody — the
 * same status and the same whole body — and that answer is 404 with `code`.
 */
async function expectSameAsMissing(
  api: ChatApi,
  route: RouteCall,
  foreignId: string,
  code: string,
): Promise<void> {
  const label = `${route.method.toUpperCase()} ${route.path(':id')}${route.body === undefined ? '' : ` ${JSON.stringify(route.body)}`}`;

  const foreign = await api.raw(
    route.method,
    route.path(foreignId),
    route.body,
  );

  const missing = await api.raw(
    route.method,
    route.path(randomUUID()),
    route.body,
  );

  expect({
    route: label,
    status: foreign.status,
    body: foreign.body as unknown,
  }).toEqual({
    route: label,
    status: missing.status,
    body: missing.body as unknown,
  });

  expect({
    route: label,
    errorCode: (await expectError(missing, 404)).errorCode,
  }).toEqual({ route: label, errorCode: code });
}

const AGENT_ROUTES: readonly RouteCall[] = [
  { method: 'get', path: (id) => `/agents/${id}/history` },
  { method: 'get', path: (id) => `/agents/${id}/inherited` },
  { method: 'get', path: (id) => `/agents/${id}/run` },
  {
    method: 'post',
    path: (id) => `/agents/${id}/messages`,
    // The key is required, or a 400 would stand in for the 404 under test; every call with it is refused, so none takes it.
    body: {
      text: "INT-4: a message to someone else's agent",
      sendKey: randomUUID(),
    },
  },
  { method: 'post', path: (id) => `/agents/${id}/interrupt` },
  { method: 'post', path: (id) => `/agents/${id}/stop` },
  { method: 'post', path: (id) => `/agents/${id}/restart` },
];

/** These requests must give the same response for foreign, deleted and missing conversations. */
const THREAD_ROUTES: readonly RouteCall[] = [
  { method: 'get', path: (id) => `/threads/${id}` },
  {
    method: 'patch',
    path: (id) => `/threads/${id}`,
    body: { title: 'INT-4: renamed by someone else' },
  },
  { method: 'delete', path: (id) => `/threads/${id}` },
  { method: 'get', path: (id) => `/threads/${id}/history` },
  { method: 'get', path: (id) => `/threads/${id}/agents` },
  { method: 'post', path: (id) => `/threads/${id}/interrupt` },
  // another user's conversation keeps its notification level
  {
    method: 'put',
    path: (id) => `/threads/${id}/notification-level`,
    body: { level: 'off' },
  },
];

/** The body of every 404 `THREAD_NOT_FOUND`. */
const THREAD_NOT_FOUND_BODY = {
  statusCode: 404,
  message: 'Thread not found',
  error: 'Not Found',
  errorCode: 'THREAD_NOT_FOUND',
};

/**
 * The rows of the owner's tree that a foreign call could change — the conversation, which is its root session row (with
 * its row version), the tasks, their queues, histories and questions (question tasks with their answers). Read through
 * the harness pool.
 */
async function treeSnapshot(
  harness: TestApp,
  threadId: string,
  rootId: string,
): Promise<Record<string, unknown[]>> {
  const read = async (sql: string, params: unknown[]): Promise<unknown[]> =>
    (await harness.pool.query(sql, params)).rows;

  return {
    conversation: await read(
      'SELECT id, parent_id, owner_id, title, updated_at, xmin::text AS version FROM app.conversations WHERE id = $1',
      [threadId],
    ),
    tasks: await read(
      'SELECT task_id, parent_id, status, wait_reason, step_no FROM app.runtime_tasks WHERE root_id = $1 ORDER BY task_id',
      [rootId],
    ),
    inbox: await read(
      `SELECT i.message_id, i.recipient_id, i.kind, i.delivered_at FROM app.runtime_inbox i
         JOIN app.runtime_tasks t ON t.task_id = i.recipient_id WHERE t.root_id = $1 ORDER BY i.message_id`,
      [rootId],
    ),
    history: await read(
      `SELECT m.conversation_id, count(*)::int AS entries FROM app.messages m
         JOIN app.runtime_tasks t ON t.task_id = m.conversation_id WHERE t.root_id = $1
         GROUP BY m.conversation_id ORDER BY m.conversation_id`,
      [rootId],
    ),
    decisions: await read(
      "SELECT task_id, status, result FROM app.runtime_tasks WHERE root_id = $1 AND type = 'runtime.question' ORDER BY task_id",
      [rootId],
    ),
  };
}

async function ledgerCalls(
  harness: TestApp,
  ownerId: string,
): Promise<{ agentCalls: number; withoutTask: number }> {
  const { rows } = await harness.pool.query<{
    agentCalls: number;
    withoutTask: number;
  }>(
    `SELECT count(task_id)::int AS "agentCalls", (count(*) - count(task_id))::int AS "withoutTask"
       FROM app.runtime_model_calls WHERE owner_id = $1`,
    [ownerId],
  );

  const [counts] = rows;
  if (counts === undefined) throw new Error('the ledger count returned no row');

  return counts;
}

/**
 * The `tool_decision` records of one agent's history as `[approved, grant]`, in order (`grant`
 * `null` when the user decided alone). Read through the harness pool: the API shows no grant.
 */
async function decisionGrants(
  harness: TestApp,
  conversationId: string,
): Promise<[unknown, unknown][]> {
  const { rows } = await harness.pool.query<{
    content: Record<string, unknown>;
  }>(
    "SELECT content FROM app.messages WHERE conversation_id = $1 AND kind = 'tool_decision' ORDER BY seq",
    [conversationId],
  );

  return rows.map(({ content }) => [
    content['approved'],
    content['grant'] ?? null,
  ]);
}

/** The pairs a conversation's root allows (`conversations.granted_tools`). */
async function grantedTools(
  harness: TestApp,
  conversationId: string,
): Promise<unknown> {
  const { rows } = await harness.pool.query<{ grantedTools: unknown }>(
    'SELECT granted_tools AS "grantedTools" FROM app.conversations WHERE id = $1',
    [conversationId],
  );

  return rows[0]?.grantedTools;
}

async function deletedTreeState(
  harness: TestApp,
  rootId: string,
): Promise<Record<string, unknown[]>> {
  const ledger = await harness.pool.query(
    `SELECT c.call_id, c.cost_usd FROM app.runtime_model_calls c
       JOIN app.runtime_tasks t ON t.task_id = c.task_id WHERE t.root_id = $1 ORDER BY c.call_id`,
    [rootId],
  );

  return {
    ...(await treeSnapshot(harness, rootId, rootId)),
    ledger: ledger.rows,
  };
}

/**
 * Root sessions of the owner: sessions without a parent, each a run of the `chat` record. Every one is a
 * conversation.
 */
const OWNER_ROOT_SESSIONS = `FROM app.conversations s
       JOIN app.agent_versions v ON v.id = s.agent_version_id
       JOIN app.agents a ON a.id = v.agent_id
       WHERE s.owner_id = $1 AND s.parent_id IS NULL AND a.builtin_key = 'chat'`;

describe('agent chat: integration (real AppModule + real Postgres + real MCP fixture, scripted model)', () => {
  // One boot of `AppModule` per file: two apps with workers over one database would step each other's tasks with the
  // wrong model double.
  let harness: TestApp;
  /** The run's role of the file's users; deleted with the model in `afterAll`. */
  let roleId: string | undefined;
  /** The file's administrator; deleted in `afterAll`. */
  let adminId: string | undefined;
  /** Gives the built-in records back their models; run in `afterAll` before the run's rows go. */
  let restoreBuiltins: (() => Promise<void>) | undefined;
  /** Gives the platform back its default models (`useRunModels`); run in `afterAll` before the run's rows go. */
  let restoreModels: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    harness = await createTestApp({
      workers: true,
      mcpServers: ['logs', 'backoffice'],
      faults: (files) => [
        holdCall('get_trace', TRACE_INT2_B, files.latch(FIXTURE_LATCHES.int2b)),
        holdCall('get_trace', TRACE_INT2_C, files.latch(FIXTURE_LATCHES.int2c)),
        holdCall('get_trace', TRACE_INT3_C, files.latch(FIXTURE_LATCHES.int3c)),
        holdCall('get_trace', TRACE_INT4, files.latch(FIXTURE_LATCHES.int4)),
      ],
    });

    // Every first message starts a title in the background; it answers, so no title call fails.
    harness.model.completeText({ text: GENERATED_TITLE });

    // One administrator per file creates the users; each signs in with a cookie of its own.
    const admin = await seedSuperAdmin(
      harness.app,
      `e2e-admin-${randomUUID()}`,
    );

    adminId = admin.id;

    // The file's model and rights: the run's provider, default model and role, never the developer's rows or rights.
    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });

    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, DEFAULT_MODEL);

    const role = await allowRole(harness.app, admin, {
      name: 'chat',
      models: [DEFAULT_MODEL],
      servers: [LOGS_SERVER, BACKOFFICE_SERVER],
    });

    roleId = role.id;

    const user = async () => {
      const session = await createUser(harness.app, admin);
      await role.add(session);
      return session;
    };

    INT1 = {
      a: await user(),
      b: await user(),
      e: await user(),
      f: await user(),
    };

    INT2 = { a: await user(), b: await user(), c: await user() };
    INT3 = { a: await user(), b: await user(), c: await user() };
    // A: the owner of the data; B: the other user who calls every route with A's ids.
    INT4 = { a: await user(), b: await user() };
    UC9 = { anna: await user(), boris: await user() };
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (harness === undefined) return;

    for (const name of Object.values(FIXTURE_LATCHES)) {
      harness.fixtureLog.latch(name).release();
    }

    try {
      try {
        await restoreBuiltins?.();
        await restoreModels?.();
      } finally {
        await removeRunRows(harness.pool, {
          models: [DEFAULT_MODEL],
          roles: roleId === undefined ? [] : [roleId],
          users: adminId === undefined ? [] : [adminId],
        });
      }
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  it(
    'the first message creates the root with its text as the task, the answer arrives as delta events from offset 0 followed by a tree note, the history holds one answer and no draft, the next message goes to the same root, and an interrupt of the free chat is not_active',
    async () => {
      // Given: the id of a new conversation (nothing is written before its first message) and a stream watching it
      const api = chatApi(harness.app, INT1.a);
      const firstMessage = 'INT-1 A: what does the trace show?';
      const secondMessage = 'INT-1 A: and what caused them?';
      // The answer is held until the 202 is back, so the parts are published after the first send returned.
      const answerHeld = createLatch();

      const chat = harness.model.script({ task: firstMessage }, [
        { text: ['The trace ', 'shows two ', 'errors.'], latch: answerHeld },
        { text: 'Both errors are timeouts.' },
      ]);

      const thread = await api.createThread();
      expect(thread.title).toBeNull();

      expect(
        await expectError(api.raw('get', `/threads/${thread.id}/history`), 404),
      ).toEqual(THREAD_NOT_FOUND_BODY);

      expect((await api.listThreads()).threads).toEqual([]);

      const stream = await openStream(
        harness.app,
        INT1.a,
        `thread:${thread.id}`,
      );

      try {
        const ready = await stream.next('ready');
        expect(stream.events[0]?.type).toBe('ready');
        expect(ready.retry).toBe(STREAM_RETRY_MS);

        // When: the first message is sent and the answer streams in three parts
        expect(await api.send(thread.id, firstMessage)).toEqual({
          messageId: null,
        });

        await answerHeld.reached();
        answerHeld.open();

        // Then: the parts arrive as delta events from offset 0, the first part alone, the texts adding up to the answer
        await stream.until(
          (events) =>
            textDeltasOf(events)
              .map((delta) => delta.text)
              .join('') === 'The trace shows two errors.',
          'the whole first answer in delta events',
        );

        const deltas = textDeltasOf(stream.events);
        expect(deltas[0]).toMatchObject({ offset: 0, text: 'The trace ' });

        expect(deltas.map((delta) => delta.offset)).toEqual(
          deltas.map((_, index) =>
            deltas
              .slice(0, index)
              .reduce((length, delta) => length + delta.text.length, 0),
          ),
        );

        // Then: a tree note announces the answer row; the history holds the task and ONE answer, no draft
        const reader = liveReader(api, thread.id);

        await untilNoted(
          stream,
          thread.id,
          () => reader.read(),
          () => reader.entries.some((entry) => entry.kind === 'model_answer'),
          'the first answer',
        );

        const answered = await untilIdle(
          api,
          thread.id,
          (view) => view.entries.length === 2,
          'the first answer to settle',
        );

        expect(linesOf(answered.entries)).toEqual([
          'task: INT-1 A: what does the trace show?',
          'model_answer: The trace shows two errors. []',
        ]);

        const rootId = answered.chat.rootAgentId;
        if (rootId === null) {
          throw new Error('the conversation row did not get the root id');
        }

        expect(new Set(deltas.map((delta) => delta.agentId))).toEqual(
          new Set([rootId]),
        );

        expect(chat.calls).toHaveLength(1);

        // When: the next message is sent
        const second = await api.send(thread.id, secondMessage);

        // Then: it is queued (a message id), lands in the SAME root's history and gets one more answer
        expect(second.messageId).toEqual(expect.any(String));
        await chat.called(2);

        const continued = await untilIdle(
          api,
          thread.id,
          (view) => view.entries.length === 4,
          'the second answer',
        );

        expect(continued.chat.rootAgentId).toBe(rootId);

        expect(linesOf(continued.entries)).toEqual([
          'task: INT-1 A: what does the trace show?',
          'model_answer: The trace shows two errors. []',
          'user_message: INT-1 A: and what caused them?',
          'model_answer: Both errors are timeouts. []',
        ]);

        // When: the free chat is interrupted; Then: nothing was active and nothing is written
        expect(await api.interrupt(thread.id)).toEqual({
          outcome: 'not_active',
        });

        expect((await api.history(thread.id)).entries).toHaveLength(4);
      } finally {
        answerHeld.open();
        stream.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "a background agent's tool confirmation and report reach the open stream as tree notes, the decision resolves, the chat answers the report by itself, and a reload returns exactly what the live reads produced",
    async () => {
      // Given: the chat reads a trace, starts a writer from the general agent record and answers; the writer asks to
      // create an incident note (held for confirmation), the chat answers the notice that the writer waits, and,
      // after the decision, the writer reports
      const api = chatApi(harness.app, INT1.b);
      const task = 'INT-1 B: check the trace and have the incident noted';
      const writerTask = 'INT-1 B: write the incident note';
      const writerHeld = createLatch();
      const reportHeld = createLatch();

      harness.model.script({ task }, [
        { calls: [{ tool: GET_TRACE, args: TRACE_B }] },
        {
          calls: [
            {
              tool: 'start_agent',
              args: {
                agent: GENERAL_PURPOSE.name,
                description: 'incident writer',
                prompt: writerTask,
              },
            },
          ],
        },
        { text: 'A writer is filing the note.' },
        { text: 'The writer waits for your confirmation.' },
        { text: 'The writer filed the note.' },
      ]);

      harness.model.script({ task: writerTask }, [
        {
          calls: [{ tool: CREATE_INCIDENT_NOTE, args: NOTE_B }],
          latch: writerHeld,
        },
        { text: 'Note filed.', latch: reportHeld },
      ]);

      const thread = await api.createThread();

      const stream = await openStream(
        harness.app,
        INT1.b,
        `thread:${thread.id}`,
      );

      const reader = liveReader(api, thread.id);

      try {
        await stream.next('ready');

        // When: the user sends the message
        expect(await api.send(thread.id, task)).toEqual({ messageId: null });

        // Then: a tree note shows the writer started under the chat
        const started = await untilNoted(
          stream,
          thread.id,
          () => reader.read(),
          (view) => view.agents.length === 1,
          'the writer',
        );

        expect(
          started.view.agents.map(
            (agent) =>
              `${agent.name} ${agent.description} ${agent.children.length}`,
          ),
        ).toEqual([`${GENERAL_PURPOSE.name} incident writer 0`]);

        const writerId = started.view.agents[0]?.agentId;

        // The writer asks only after the chat's turn ended, so the notice of its wait comes as a turn of its own
        await untilIdle(
          api,
          thread.id,
          (view) => view.entries.length === 6,
          'the chat to answer the start of the writer',
        );

        writerHeld.open();

        // Then: a tree note shows its request open, with the agent's description and the arguments,
        // while the chat itself took no new user message
        const requested = await untilNoted(
          stream,
          thread.id,
          () => reader.read(),
          (view) =>
            view.decisions.some((decision) => decision.status === 'open'),
          "the writer's open request",
        );

        expect(requested.view.decisions).toHaveLength(1);
        const [request] = requested.view.decisions;
        if (request === undefined) throw new Error('no request in the view');

        expect(request).toMatchObject({
          agentId: writerId,
          description: 'incident writer',
          kind: AGENTS_TOOL_CONFIRMATION,
          tool: 'create_incident_note',
          server: BACKOFFICE_SERVER,
          args: NOTE_B,
          status: 'open',
          resolution: null,
          // The fixture server's title of the tool and of its arguments, read from its tool list
          toolTitle: 'Create an incident note',
          argLabels: { orderId: 'Order', text: 'Text' },
        });

        expect(['idle', 'working']).toContain(requested.view.chat.status);
        expect(requested.view.pending).toEqual([]);

        // The chat answers the notice that its writer waits for the user
        await untilIdle(
          api,
          thread.id,
          (view) => view.entries.length === 8,
          'the chat to answer the notice of the waiting writer',
        );

        // When: the user approves the request from the conversation
        expect(await api.decide(request.decisionId, { approve: true })).toEqual(
          { outcome: 'resolved' },
        );

        // Then: a tree note shows it resolved, with the decision and the final arguments
        const resolved = await untilNoted(
          stream,
          thread.id,
          () => reader.read(),
          (view) => view.decisions[0]?.status === 'resolved',
          'the resolved request',
        );

        expect(resolved.view.decisions).toHaveLength(1);

        expect(resolved.view.decisions[0]).toMatchObject({
          decisionId: request.decisionId,
          status: 'resolved',
          resolution: { approve: true, args: NOTE_B },
        });

        // When: the writer reports
        await reportHeld.reached();
        reportHeld.open();

        await untilNoted(
          stream,
          thread.id,
          () => reader.read(),
          () => reader.entries.some((entry) => entry.kind === 'child_report'),
          "the writer's report",
          2000,
        );

        // Then: the chat answers the report by itself, without a user message. The step that takes the report
        // writes it and its answer in one commit, so the note that showed the report may have shown the answer too:
        // a further note is awaited only while the answer is not among the entries the notes' reads brought
        const answeredReport = () =>
          reader.entries.at(-1)?.kind === 'model_answer' &&
          reader.entries.some((entry) => entry.kind === 'child_report');

        if (!answeredReport()) {
          await untilNoted(
            stream,
            thread.id,
            () => reader.read(),
            answeredReport,
            "the chat's answer to the report",
          );
        }

        await untilIdle(
          api,
          thread.id,
          (view) => view.entries.length === 10,
          'the chat to settle after the report',
        );

        const live = await reader.read();

        expect(linesOf(reader.entries)).toEqual([
          'task: INT-1 B: check the trace and have the incident noted',
          `model_answer:  [${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace success',
          'model_answer:  [start_agent]',
          'tool_result: start_agent success',
          'model_answer: A writer is filing the note. []',
          `notice: Your subagent "incident writer" (agent ${writerId}) is waiting for the user to confirm a call. It goes on once the user answers its card; its report comes later.`,
          'model_answer: The writer waits for your confirmation. []',
          'child_report: incident writer completed',
          'model_answer: The writer filed the note. []',
        ]);

        expect(
          fixtureCallsOf(harness.fixtureLog.callLog, {
            tool: 'create_incident_note',
            args: NOTE_B,
          }),
        ).toHaveLength(1);

        // Then: a reload from the start equals the sum of the live reads: no duplicate seq, no gap, the
        // same call outcomes, the same resolved request and the same agent tree
        const reloaded = await api.history(thread.id, 0);
        const liveSeqs = reader.entries.map((entry) => entry.seq);
        expect(new Set(liveSeqs).size).toBe(liveSeqs.length);
        expect(reloaded.entries.map((entry) => entry.seq)).toEqual(liveSeqs);
        expect(linesOf(reloaded.entries)).toEqual(linesOf(reader.entries));

        expect(
          reloaded.entries.filter((entry) => entry.kind === 'tool_result'),
        ).toEqual(
          reader.entries.filter((entry) => entry.kind === 'tool_result'),
        );

        expect(reloaded.decisions).toEqual(live.decisions);
        expect(reloaded.agents).toEqual(live.agents);

        expect(reloaded.agents.map((agent) => agent.status)).toEqual([
          'completed',
        ]);
      } finally {
        writerHeld.open();
        reportHeld.open();
        stream.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "a new stream opens with ready, and after the hub's LISTEN connection is cut the stream gets ready again and notes resume without duplicated or lost entries",
    async () => {
      // Given: a conversation with one answered message, read live through a first stream
      const api = chatApi(harness.app, INT1.e);
      const task = 'INT-1 E: first message';

      harness.model.script({ task }, [
        { text: 'First answer.' },
        { text: 'Second answer.' },
        { text: 'Third answer.' },
      ]);

      const thread = await api.createThread();
      const reader = liveReader(api, thread.id);

      const firstStream = await openStream(
        harness.app,
        INT1.e,
        `thread:${thread.id}`,
      );

      let secondStream: SseStream | undefined;

      try {
        await firstStream.next('ready');
        await api.send(thread.id, task);

        await untilNoted(
          firstStream,
          thread.id,
          () => reader.read(),
          () => reader.entries.some((entry) => entry.kind === 'model_answer'),
          'the first answer',
        );

        await untilIdle(
          api,
          thread.id,
          (view) => view.entries.length === 2,
          'the first answer to settle',
        );

        await reader.read();
        const lastSeq = reader.entries.at(-1)?.seq ?? 0;

        // When: the client drops the stream and opens a new one
        firstStream.close();

        secondStream = await openStream(
          harness.app,
          INT1.e,
          `thread:${thread.id}`,
        );

        // Then: its first event is `ready` and no earlier note is replayed
        const ready = await secondStream.next('ready');
        expect(ready.retry).toBe(STREAM_RETRY_MS);

        expect(secondStream.events.map((event) => event.type)).toEqual([
          'ready',
        ]);

        // Then: a re-read from the last known number returns only the entries after it
        await api.send(thread.id, 'INT-1 E: second message');

        await untilNoted(
          secondStream,
          thread.id,
          () => reader.read(),
          () =>
            reader.entries.filter((entry) => entry.kind === 'model_answer')
              .length === 2,
          'the second answer',
        );

        await untilIdle(
          api,
          thread.id,
          (view) => view.entries.length === 4,
          'the second answer to settle',
        );

        expect(
          linesOf((await api.history(thread.id, lastSeq)).entries),
        ).toEqual([
          'user_message: INT-1 E: second message',
          'model_answer: Second answer. []',
        ]);

        // When: the hub's LISTEN connection is terminated in the database
        const { rows: hubSessions } = await harness.pool.query<{ pid: number }>(
          'SELECT pid FROM pg_stat_activity WHERE query LIKE $1 AND datname = current_database()',
          ['LISTEN %"agent_text_delta"%'],
        );

        expect(hubSessions.length).toBeGreaterThanOrEqual(1);

        for (const { pid } of hubSessions) {
          await harness.pool.query('SELECT pg_terminate_backend($1)', [pid]);
        }

        // Then: the open stream gets `ready` again once LISTEN is back, and a new entry is announced by a note
        await secondStream.next('ready', 15_000);
        await api.send(thread.id, 'INT-1 E: third message');

        await untilNoted(
          secondStream,
          thread.id,
          () => reader.read(),
          () =>
            reader.entries.filter((entry) => entry.kind === 'model_answer')
              .length === 3,
          'the third answer after LISTEN came back',
        );

        await untilIdle(
          api,
          thread.id,
          (view) => view.entries.length === 6,
          'the third answer to settle',
        );

        await reader.read();

        // Then: the live reads hold every entry once, as a reload does
        expect(linesOf(reader.entries)).toEqual([
          'task: INT-1 E: first message',
          'model_answer: First answer. []',
          'user_message: INT-1 E: second message',
          'model_answer: Second answer. []',
          'user_message: INT-1 E: third message',
          'model_answer: Third answer. []',
        ]);

        const reloaded = await api.history(thread.id, 0);

        expect(reloaded.entries.map((entry) => entry.seq)).toEqual(
          reader.entries.map((entry) => entry.seq),
        );
      } finally {
        firstStream.close();
        secondStream?.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'two first messages sent together create one root, one is the task and the other sits in its queue',
    async () => {
      // Given: the id of a new conversation; either message may become the task
      const api = chatApi(harness.app, INT1.f);
      const one = 'INT-1 F: first of two at once';
      const two = 'INT-1 F: second of two at once';

      harness.model.script({ task: one }, [], {
        thereafter: { text: 'Answer to F.' },
      });

      harness.model.script({ task: two }, [], {
        thereafter: { text: 'Answer to F.' },
      });

      const thread = await api.createThread();

      // When: two messages are sent in the same tick
      const answers = await Promise.all([
        api.send(thread.id, one),
        api.send(thread.id, two),
      ]);

      // Then: exactly one is the task (no message id) and the other went to the queue
      expect(
        answers
          .map((answer) => answer.messageId === null)
          .sort((a, b) => Number(a) - Number(b)),
      ).toEqual([false, true]);

      const taskText = answers[0]?.messageId === null ? one : two;
      const queuedText = taskText === one ? two : one;

      const settled = await untilIdle(
        api,
        thread.id,
        (view) =>
          view.pending.length === 0 &&
          view.entries.some((entry) => entry.kind === 'user_message'),
        'both messages delivered',
      );

      expect(
        linesOf(
          settled.entries.filter(
            (entry) => entry.kind === 'task' || entry.kind === 'user_message',
          ),
        ),
      ).toEqual([`task: ${taskText}`, `user_message: ${queuedText}`]);

      // Then: one root: the conversation has no other agent and the owner has one chat session
      expect(await api.threadAgents(thread.id)).toEqual([]);

      const { rows } = await harness.pool.query<{ count: number }>(
        `SELECT count(*)::int AS count ${OWNER_ROOT_SESSIONS}`,
        [INT1.f.id],
      );

      expect(rows).toEqual([{ count: 1 }]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a conversation lists its agents without the root, and the awaiting count includes deep requests and drops resolved ones',
    async () => {
      // Given: three conversations of one owner — the first with a parent-child pair (the grandchild asks
      // for a confirmation) and a second agent, the second with three agents (one held working), and
      // the id of a third without a first message
      const api = chatApi(harness.app, INT2.a);
      const firstTask = 'INT-2 A: first conversation';
      const secondTask = 'INT-2 A: second conversation';
      const threeHeld = createLatch();

      harness.model.script(
        { task: firstTask },
        [
          {
            calls: [
              startAgent('A1 parent', 'INT-2 A: parent assignment'),
              startAgent('A1 second', 'INT-2 A: second assignment'),
            ],
          },
        ],
        { thereafter: { text: 'First conversation noted.' } },
      );

      harness.model.script(
        { task: 'INT-2 A: parent assignment' },
        [
          {
            calls: [
              startAgent('A1 grandchild', 'INT-2 A: grandchild assignment'),
            ],
          },
        ],
        { thereafter: { text: 'Parent noted.' } },
      );

      harness.model.script(
        { task: 'INT-2 A: grandchild assignment' },
        [{ calls: [{ tool: CREATE_INCIDENT_NOTE, args: NOTE_INT2_A }] }],
        { thereafter: { text: 'Grandchild done.' } },
      );

      harness.model.script({ task: 'INT-2 A: second assignment' }, [], {
        thereafter: { text: 'Second done.' },
      });

      harness.model.script(
        { task: secondTask },
        [
          {
            calls: [
              startAgent('A2 one', 'INT-2 A: one assignment'),
              startAgent('A2 two', 'INT-2 A: two assignment'),
              startAgent('A2 three', 'INT-2 A: three assignment'),
            ],
          },
        ],
        { thereafter: { text: 'Second conversation noted.' } },
      );

      harness.model.script({ task: 'INT-2 A: one assignment' }, [], {
        thereafter: { text: 'One done.' },
      });

      harness.model.script({ task: 'INT-2 A: two assignment' }, [], {
        thereafter: { text: 'Two done.' },
      });

      harness.model.script({ task: 'INT-2 A: three assignment' }, [
        { text: 'Three done.', latch: threeHeld },
      ]);

      try {
        const first = await api.createThread();
        await api.send(first.id, firstTask);
        await api.renameThread(first.id, 'INT-2 A: first');

        const firstView = await waitFor(
          () => api.history(first.id),
          (view) =>
            view.agents.length === 2 &&
            view.agents.some((agent) => agent.children.length === 1) &&
            view.decisions.some((decision) => decision.status === 'open'),
          "the first conversation's agents and the grandchild's open request",
        );

        const second = await api.createThread();
        await api.send(second.id, secondTask);
        await api.renameThread(second.id, 'INT-2 A: second');
        await threeHeld.reached();

        const secondView = await waitFor(
          () => api.history(second.id),
          (view) => view.agents.length === 3,
          "the second conversation's three agents",
        );

        const third = await api.createThread();

        const agents = [...firstView.agents, ...secondView.agents];

        // Then: each top agent carries the record it started from (here the general agent for every one)
        expect(agents.map((agent) => agent.origin?.recordId)).toEqual(
          agents.map(() => GENERAL_PURPOSE.id),
        );

        // Then: a conversation lists its own agents without the root; an id without a first message is no conversation
        expect((await api.threadAgents(first.id)).map(nodeLine)).toEqual([
          'A1 parent [A1 grandchild []]',
          'A1 second []',
        ]);

        expect(
          (await api.threadAgents(second.id)).map(nodeLine).sort(),
        ).toEqual(['A2 one []', 'A2 three []', 'A2 two []']);

        expect(
          await expectError(api.raw('get', `/threads/${third.id}/agents`), 404),
        ).toEqual(THREAD_NOT_FOUND_BODY);

        // Then: the awaiting count holds the grandchild's request and drops it once it is decided
        expect(await api.awaiting()).toEqual({ count: 1 });
        const [request] = firstView.decisions;
        if (request === undefined) {
          throw new Error('no request of the grandchild');
        }

        const grandchild = agentNamed(
          agentNamed(firstView.agents, 'A1 parent').children,
          'A1 grandchild',
        );

        expect([request.agentId, grandchild.depth]).toEqual([
          grandchild.agentId,
          2,
        ]);

        expect(await api.decide(request.decisionId, { approve: true })).toEqual(
          { outcome: 'resolved' },
        );

        expect(await api.awaiting()).toEqual({ count: 0 });

        // When: a working agent is stopped; Then: its conversation's tree shows its new status
        const three = agentNamed(agents, 'A2 three');
        expect(three.status).toBe('working');

        expect(await api.stopAgent(three.agentId)).toEqual({
          stopped: [three.agentId],
        });

        expect(
          agentNamed(await api.threadAgents(second.id), 'A2 three').status,
        ).toBe('stopped');
      } finally {
        threeHeld.open();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "an agent page returns its entries, pending, own requests and children, a fork's inherited history stops at the fork point, and a run view exists only for a deep agent",
    async () => {
      // Given: the chat starts a reader and a fork of itself, then asks for a research brief; the
      // reader reads a trace (held), starts a helper that asks for a confirmation (the reader answers the notice
      // that it waits) and reports; the deep agent starts a plan and an answer step
      const api = chatApi(harness.app, INT2.b);
      const task = 'INT-2 B: read, fork and research';
      const readerTask = 'INT-2 B: reader assignment';
      const forkTask = 'INT-2 B: fork assignment';
      const helperTask = 'INT-2 B: helper assignment';
      const question = 'INT-2 B: how do payments fail?';
      const planTask = 'INT-2 B: plan assignment';
      const answerTask = 'INT-2 B: answer assignment';
      const queued = 'INT-2 B: also check the queue';
      const held = harness.fixtureLog.latch(FIXTURE_LATCHES.int2b);
      const helperHeld = createLatch();

      harness.model.script(
        { task },
        [
          {
            calls: [
              startAgent('B reader', readerTask),
              startAgent('B fork', forkTask, FORK),
            ],
          },
          { calls: [{ tool: START_DEEP_AGENT, args: briefArgs(question) }] },
        ],
        { thereafter: { text: 'Noted.' } },
      );

      harness.model.script(
        { task: readerTask },
        [
          { calls: [{ tool: GET_TRACE, args: TRACE_INT2_B }] },
          { calls: [startAgent('B helper', helperTask)] },
          { text: 'Helper started.' },
          { text: 'Helper waits for the user.' },
        ],
        { thereafter: { text: 'Helper reported.' } },
      );

      harness.model.script(
        { task: helperTask },
        [
          {
            calls: [{ tool: CREATE_INCIDENT_NOTE, args: NOTE_INT2_B }],
            latch: helperHeld,
          },
        ],
        { thereafter: { text: 'Helper done.' } },
      );

      harness.model.script({ task: forkTask }, [], {
        thereafter: { text: 'Fork done.' },
      });

      harness.model.script(
        { task: briefTask(question) },
        [
          { calls: [delegate(PLAN_STEP, planTask)] },
          { calls: [delegate(ANSWER_STEP, answerTask)] },
        ],
        { thereafter: { text: 'Run done.' } },
      );

      harness.model.script({ task: subagentTask(question, planTask) }, [], {
        thereafter: { text: '1. logs' },
      });

      harness.model.script({ task: subagentTask(question, answerTask) }, [], {
        thereafter: { text: 'The answer.' },
      });

      try {
        const thread = await api.createThread();
        await api.send(thread.id, task);
        await api.renameThread(thread.id, 'INT-2 B: thread');
        await untilFixtureCall(TRACE_INT2_B, harness.fixtureLog.callLog);

        const started = await waitFor(
          () => api.history(thread.id),
          (view) =>
            view.agents.length === 2 &&
            view.decisions.some(
              (decision) =>
                decision.kind === AGENTS_BRIEF_CONFIRMATION &&
                decision.status === 'open',
            ),
          'the reader, the fork and the brief',
        );

        const rootId = started.chat.rootAgentId;
        const readerId = agentNamed(started.agents, 'B reader').agentId;
        const forkId = agentNamed(started.agents, 'B fork').agentId;

        // When: the user writes to the reader while its call is held
        const sent = await api.sendToAgent(readerId, queued);

        // Then: the message waits in the reader's queue
        expect(sent.messageId).toEqual(expect.any(String));
        const busy = await api.agentPage(readerId);
        expect(busy.agent.status).toBe('working');

        expect(
          busy.pending.map((message) =>
            message.source === 'report'
              ? 'report'
              : `${message.source} ${message.text}`,
          ),
        ).toEqual([`user ${queued}`]);

        expect(busy.pending.map((message) => message.messageId)).toEqual([
          sent.messageId,
        ]);

        // When: the brief is confirmed and the read call is released
        const brief = started.decisions.find(
          (decision) => decision.kind === AGENTS_BRIEF_CONFIRMATION,
        );

        if (brief === undefined) throw new Error('no brief in the view');

        expect(await api.decide(brief.decisionId, { approve: true })).toEqual({
          outcome: 'resolved',
        });

        held.release();

        // Then: the helper's request is on the helper's page only, and the helper names its parent
        const helperStarted = await waitFor(
          () => api.agentPage(readerId),
          (page) =>
            page.children.length === 1 &&
            linesOf(page.entries).includes('model_answer: Helper started. []'),
          "the reader's helper",
        );

        const helperId = agentNamed(helperStarted.children, 'B helper').agentId;
        // The helper asks only after the reader's turn ended, so the notice of its wait comes as a turn of its own
        helperHeld.open();

        const helperAsks = await waitFor(
          () => api.agentPage(helperId.toUpperCase()),
          (page) =>
            page.decisions.some((decision) => decision.status === 'open'),
          "the helper's open request",
        );

        expect(helperAsks.agent).toMatchObject({
          depth: 2,
          parentId: readerId,
          parentDescription: 'B reader',
        });

        expect(helperAsks.decisions).toHaveLength(1);

        expect(helperAsks.decisions[0]).toMatchObject({
          agentId: helperId,
          description: 'B helper',
          kind: AGENTS_TOOL_CONFIRMATION,
          tool: 'create_incident_note',
          server: BACKOFFICE_SERVER,
          args: NOTE_INT2_B,
          status: 'open',
        });

        expect((await api.agentPage(readerId)).decisions).toEqual([]);
        const helperRequest = helperAsks.decisions[0];
        if (helperRequest === undefined) {
          throw new Error('no request of the helper');
        }

        expect(
          await api.decide(helperRequest.decisionId, { approve: true }),
        ).toEqual({ outcome: 'resolved' });

        // Then: the reader's page holds its whole work in order, its conversation, no queue, no request of its own
        const reader = await waitFor(
          () => api.agentPage(readerId),
          (page) => page.agent.status === 'completed',
          "the reader to finish after the helper's report",
        );

        expect(reader.agent).toMatchObject({
          agentId: readerId,
          parentId: rootId,
          depth: 1,
          name: GENERAL_PURPOSE.name,
          origin: { recordId: GENERAL_PURPOSE.id, subagent: null },
          description: 'B reader',
          model: DEFAULT_MODEL,
          threadId: thread.id,
        });

        expect(reader.agent).not.toHaveProperty('parentDescription');

        expect(linesOf(reader.entries)).toEqual([
          'task: INT-2 B: reader assignment',
          `model_answer:  [${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace success',
          'user_message: INT-2 B: also check the queue',
          'model_answer:  [start_agent]',
          'tool_result: start_agent success',
          'model_answer: Helper started. []',
          `notice: Your subagent "B helper" (agent ${helperId}) is waiting for the user to confirm a call. It goes on once the user answers its card; its report comes later.`,
          'model_answer: Helper waits for the user. []',
          'child_report: B helper completed',
          'model_answer: Helper reported. []',
        ]);

        const read = reader.entries.find(
          (entry) =>
            entry.kind === 'tool_result' && entry.content.tool === 'get_trace',
        );

        expect(
          read?.kind === 'tool_result'
            ? [read.content.server, read.content.args]
            : null,
        ).toEqual([LOGS_SERVER, TRACE_INT2_B]);

        expect([reader.pending, reader.decisions, reader.nextAfterSeq]).toEqual(
          [[], [], null],
        );

        expect(
          reader.children.map(
            (child) => `${child.description} ${child.status}`,
          ),
        ).toEqual(['B helper completed']);

        // Then: the fork's inherited history is the chat's history up to the fork point and nothing after it
        const fork = await api.agentPage(forkId);
        const forkedFrom = fork.agent.forkedFrom;
        if (forkedFrom === null) throw new Error('the fork has no fork point');

        expect([fork.agent.name, forkedFrom.agentId]).toEqual([
          CHAT.name,
          rootId,
        ]);

        const inherited = await api.inherited(forkId);

        expect(linesOf(inherited.entries)).toEqual([
          'task: INT-2 B: read, fork and research',
        ]);

        expect(inherited.nextAfterSeq).toBeNull();

        expect(
          inherited.entries.filter(
            (entry) => entry.seq > forkedFrom.throughSeq,
          ),
        ).toEqual([]);

        const chatHistory = await api.history(thread.id);

        expect(
          chatHistory.entries.some(
            (entry) => entry.seq > forkedFrom.throughSeq,
          ),
        ).toBe(true);

        expect(await api.inherited(readerId)).toEqual({
          entries: [],
          nextAfterSeq: null,
        });

        // Then: the run view exists for the deep agent (with the record it started from) and not for a plain agent
        const ran = await waitFor(
          () => api.history(thread.id),
          (view) =>
            view.agents.some(
              (agent) =>
                agent.origin?.recordId === DEEP_RESEARCH.id &&
                agent.status === 'completed',
            ),
          'the deep agent run to finish',
        );

        const deepAgent = agentNamed(ran.agents, question);
        expect(deepAgent.origin).toMatchObject(DEEP_RESEARCH_ORIGIN);
        const run = await api.run(deepAgent.agentId);

        expect([run.origin.recordId, run.brief]).toEqual([
          DEEP_RESEARCH.id,
          { question, boundaries: '', result: '' },
        ]);

        const deepAgentPage = await api.agentPage(deepAgent.agentId);
        expect(deepAgentPage.agent.origin).toMatchObject(DEEP_RESEARCH_ORIGIN);
        expect(deepAgentPage.agent).not.toHaveProperty('parentDescription');

        expect(
          (await expectError(api.raw('get', `/agents/${readerId}/run`), 404))
            .errorCode,
        ).toBe('RUN_NOT_FOUND');
      } finally {
        held.release();
        helperHeld.open();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "the agent routes message, interrupt, stop and restart give the documented outcomes and codes, and the chat's list, message and stop tools act on the conversation's own agents",
    async () => {
      // Given: a worker that started a sub-agent (held) and reads a trace (held on the fixture)
      const api = chatApi(harness.app, INT2.c);
      const task = 'INT-2 C: start a worker';
      const workerTask = 'INT-2 C: worker assignment';
      const subTask = 'INT-2 C: sub assignment';
      const toolsTask = 'INT-2 C: start a helper';
      const helperTask = 'INT-2 C: helper assignment';
      const held = harness.fixtureLog.latch(FIXTURE_LATCHES.int2c);
      const workerHeld = createLatch();
      const subHeld = createLatch();
      const helperHeld = createLatch();
      // The chat's own tools target the helper, whose id is known once it started.
      let helperId = '';

      harness.model.script(
        { task },
        [{ calls: [startAgent('C worker', workerTask)] }],
        {
          thereafter: { text: 'Worker noted.' },
        },
      );

      harness.model.script(
        { task: workerTask },
        [
          // The sub-agent starts with the commit of its step, so the held read goes in the next one.
          { calls: [startAgent('C sub', subTask)] },
          { calls: [{ tool: GET_TRACE, args: TRACE_INT2_C }] },
          { text: 'Switched focus.', latch: workerHeld },
        ],
        { thereafter: { text: 'Worker done.' } },
      );

      harness.model.script({ task: subTask }, [
        { text: 'Sub done.', latch: subHeld },
      ]);

      harness.model.script(
        { task: toolsTask },
        [
          { calls: [startAgent('C2 helper', helperTask)] },
          { text: 'Helper started.' },
          { calls: [{ tool: 'list_agents', args: {} }] },
          { text: 'One agent works.' },
          () => ({
            calls: [
              {
                tool: 'message_agent',
                args: { agentId: helperId, message: 'Hurry up.' },
              },
            ],
          }),
          { text: 'Told it.' },
          () => ({
            calls: [{ tool: 'stop_agent', args: { agentId: helperId } }],
          }),
          { text: 'Stopped it.' },
        ],
        { thereafter: { text: 'Noted.' } },
      );

      harness.model.script({ task: helperTask }, [
        { text: 'Helper done.', latch: helperHeld },
      ]);

      try {
        const thread = await api.createThread();
        await api.send(thread.id, task);
        await untilFixtureCall(TRACE_INT2_C, harness.fixtureLog.callLog);
        await subHeld.reached();

        const started = await waitFor(
          () => api.history(thread.id),
          (view) =>
            view.agents.length === 1 && view.agents[0]?.children.length === 1,
          'the worker and its sub-agent',
        );

        const rootId = started.chat.rootAgentId;
        const worker = agentNamed(started.agents, 'C worker');
        const subId = agentNamed(worker.children, 'C sub').agentId;

        // When: a message to the working agent; Then: 202 with a message id shown in its queue
        const sent = await api.sendToAgent(
          worker.agentId,
          'INT-2 C: a note while busy',
        );

        expect(sent.messageId).toEqual(expect.any(String));

        expect(
          (await api.agentPage(worker.agentId)).pending.map(
            (message) => message.messageId,
          ),
        ).toEqual([sent.messageId]);

        // When: an interrupt; Then: `interrupted`, and the agent goes on working with the queued note
        expect(await api.interruptAgent(worker.agentId)).toEqual({
          outcome: 'interrupted',
        });

        await workerHeld.reached();

        // Then: a restart of the working agent is 409 NOT_FINISHED
        expect(
          (
            await expectError(
              api.raw('post', `/agents/${worker.agentId}/restart`),
              409,
            )
          ).errorCode,
        ).toBe('NOT_FINISHED');

        // When: the agent is stopped; Then: the answer lists it and its sub-agent
        const stop = await api.stopAgent(worker.agentId);

        expect([...stop.stopped].sort()).toEqual(
          [worker.agentId, subId].sort(),
        );

        await waitFor(
          () => api.agentPage(worker.agentId),
          (page) => page.agent.status === 'stopped',
          'the stopped worker',
        );

        // Then: a restart of the sub-agent, whose parent has finished, is 409 PARENT_FINISHED
        expect(
          (await expectError(api.raw('post', `/agents/${subId}/restart`), 409))
            .errorCode,
        ).toBe('PARENT_FINISHED');

        // When: the finished worker is restarted; Then: 201 with a NEW agent with the same task and parent
        const restarted = await api.restartAgent(worker.agentId);
        expect(restarted.agentId).not.toBe(worker.agentId);

        const fresh = await waitFor(
          () => api.agentPage(restarted.agentId),
          (page) => page.agent.status === 'completed',
          'the restarted worker to finish',
        );

        expect(fresh.agent).toMatchObject({
          parentId: rootId,
          name: GENERAL_PURPOSE.name,
          description: 'C worker',
        });

        expect(linesOf(fresh.entries)).toEqual([
          'task: INT-2 C: worker assignment',
          'model_answer: Worker done. []',
        ]);

        // When: an interrupt reaches the finished agent; Then: `not_active`
        expect(await api.interruptAgent(restarted.agentId)).toEqual({
          outcome: 'not_active',
        });

        // Given: a second conversation of the same owner whose chat starts a helper (held working)
        const tools = await api.createThread();
        await api.send(tools.id, toolsTask);
        await helperHeld.reached();

        const withHelper = await untilIdle(
          api,
          tools.id,
          (view) =>
            view.agents.length === 1 &&
            linesOf(view.entries).includes('model_answer: Helper started. []'),
          "the chat's helper",
        );

        helperId = agentNamed(withHelper.agents, 'C2 helper').agentId;

        // When: the user asks which agents work; Then: list_agents lists this conversation's helper only
        await api.send(tools.id, 'INT-2 C: which agents work?');

        const listed = await untilIdle(
          api,
          tools.id,
          (view) =>
            linesOf(view.entries).includes('model_answer: One agent works. []'),
          "the chat's answer after list_agents",
        );

        const listResult = listed.entries.find(
          (entry) =>
            entry.kind === 'tool_result' &&
            entry.content.tool === 'list_agents',
        );

        expect(
          listResult?.kind === 'tool_result'
            ? JSON.parse(listResult.content.text ?? 'null')
            : null,
        ).toEqual([
          {
            agentId: helperId,
            description: 'C2 helper',
            name: GENERAL_PURPOSE.name,
            model: DEFAULT_MODEL,
            status: 'working',
          },
        ]);

        // When: the user asks to write to the helper; Then: the parent's message stands in the helper's queue
        await api.send(tools.id, 'INT-2 C: tell it to hurry');

        await untilIdle(
          api,
          tools.id,
          (view) => linesOf(view.entries).includes('model_answer: Told it. []'),
          "the chat's answer after message_agent",
        );

        expect(
          (await api.agentPage(helperId)).pending.map((message) =>
            message.source === 'report'
              ? 'report'
              : `${message.source} ${message.text}`,
          ),
        ).toEqual(['parent Hurry up.']);

        // When: the user asks to stop the helper; Then: the helper reads `stopped`
        await api.send(tools.id, 'INT-2 C: stop it');

        await untilIdle(
          api,
          tools.id,
          (view) =>
            linesOf(view.entries).includes('model_answer: Stopped it. []'),
          "the chat's answer after stop_agent",
        );

        expect((await api.agentPage(helperId)).agent.status).toBe('stopped');

        // Then: nothing of the first conversation was touched by the chat's tools
        expect((await api.agentPage(restarted.agentId)).agent.status).toBe(
          'completed',
        );

        expect(
          (await api.threadAgents(thread.id))
            .map((node) => `${node.description} ${node.status}`)
            .sort(),
        ).toEqual(['C worker completed', 'C worker stopped']);
      } finally {
        held.release();
        workerHeld.open();
        subHeld.open();
        helperHeld.open();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a send moves a conversation to the top, and deletion hides it while preserving its history and refusing new messages',
    async () => {
      // Given: three conversations of one owner, each started by its first message, listed last changed first
      const api = chatApi(harness.app, INT3.a);

      const firsts = [1, 2, 3].map(
        (number) => `INT-3 A: first message of conversation ${number}`,
      );

      for (const first of firsts) {
        harness.model.script({ task: first }, [], {
          thereafter: { text: 'Answered.' },
        });

        const { id } = await api.createThread();
        expect(await api.send(id, first)).toEqual({ messageId: null });
      }

      const before = (await api.listThreads()).threads.map(
        (summary) => summary.id,
      );

      expect(before).toHaveLength(3);
      const bottom = before[2];
      if (bottom === undefined) throw new Error('no bottom conversation');

      await untilIdle(
        api,
        bottom,
        (view) => view.entries.length === 2,
        'the first answer in the bottom conversation',
      );

      // When: a message goes into the conversation at the bottom
      expect(
        (await api.send(bottom, 'INT-3 A: summarise the bottom conversation'))
          .messageId,
      ).toEqual(expect.any(String));

      // Then: it moves to the top; the others keep their order
      expect(
        (await api.listThreads()).threads.map((summary) => summary.id),
      ).toEqual([bottom, before[0], before[1]]);

      await untilIdle(
        api,
        bottom,
        (view) => view.entries.length === 4,
        'the answer in the bottom conversation',
      );

      // When: the conversation is deleted
      const conversationRow =
        'SELECT *, xmin::text AS version FROM app.conversations WHERE id = $1';

      const conversationBefore = (
        await harness.pool.query(conversationRow, [bottom])
      ).rows;

      await api.deleteThread(bottom);
      const rightAfterDelete = await deletedTreeState(harness, bottom);

      // Then: the list has only the other two
      expect(
        (await api.listThreads()).threads.map((summary) => summary.id),
      ).toEqual([before[0], before[1]]);

      for (const route of THREAD_ROUTES) {
        await expectSameAsMissing(api, route, bottom, 'THREAD_NOT_FOUND');
      }

      // And: a send to the deleted id is 404 with the constant body — a random id would be a first message
      const sentToDeleted = await api.raw(
        'post',
        `/threads/${bottom}/messages`,
        {
          text: 'INT-3 A: a message to the deleted conversation',
          sendKey: randomUUID(),
        },
      );

      expect({
        status: sentToDeleted.status,
        body: sentToDeleted.body as unknown,
      }).toEqual({
        status: 404,
        body: THREAD_NOT_FOUND_BODY,
      });

      // And: the rows stay, marked deleted; the root is stopped and its history kept
      const read = async (sql: string): Promise<unknown[]> =>
        (await harness.pool.query(sql, [bottom])).rows;

      expect(
        await read(
          'SELECT status, deleted_at IS NOT NULL AS deleted FROM app.runtime_tasks WHERE task_id = $1',
        ),
      ).toEqual([{ status: 'stopped', deleted: true }]);

      // And: the one mark is on every task of the tree; the conversation's row is not written
      expect(
        await read(
          'SELECT count(*)::int AS live FROM app.runtime_tasks WHERE root_id = $1 AND deleted_at IS NULL',
        ),
      ).toEqual([{ live: 0 }]);

      expect(await read(conversationRow)).toEqual(conversationBefore);

      // Four entries were shown before the delete: two messages and their two answers.
      const [history] = await read(
        'SELECT count(*)::int AS entries FROM app.messages WHERE conversation_id = $1',
      );

      expect((history as { entries: number }).entries).toBeGreaterThanOrEqual(
        4,
      );

      // And: nothing woke after those requests — no new queue message, no status change, no model call
      expect(await deletedTreeState(harness, bottom)).toEqual(rightAfterDelete);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'the generated title is written only into an empty title, a failure leaves it empty and the next send retries, and the title call is a ledger row without a task',
    async () => {
      // Given: three conversations, each answered by the chat; the title model's script changes per case
      const api = chatApi(harness.app, INT3.b);
      const titledFirst = 'INT-3 B: first message of the titled conversation';
      const failingFirst = 'INT-3 B: first message whose title fails';
      const failingSecond = 'INT-3 B: second message retries the title';
      const renamedFirst = 'INT-3 B: first message renamed meanwhile';
      const manualTitle = 'INT-3 B: my own title';
      harness.model.script({ task: titledFirst }, [{ text: 'Answer one.' }]);

      harness.model.script({ task: failingFirst }, [
        { text: 'Answer two.' },
        { text: 'Answer three.' },
      ]);

      harness.model.script({ task: renamedFirst }, [{ text: 'Answer four.' }]);
      const titleHeld = createLatch();

      try {
        // Case 1 - Given: the title model answers; When: the first message is sent
        const titles = harness.model.completeText({
          text: 'Trace error review',
        });

        const titled = await api.createThread();

        expect(await api.send(titled.id, titledFirst)).toEqual({
          messageId: null,
        });

        // Then: the title is written, and its call is a ledger row without a task beside the chat's own row
        await waitFor(
          () => api.getThread(titled.id),
          (summary) => summary.title === 'Trace error review',
          'the title',
        );

        await untilIdle(
          api,
          titled.id,
          (view) => view.entries.length === 2,
          'the first answer',
        );

        expect(await ledgerCalls(harness, INT3.b.id)).toEqual({
          agentCalls: 1,
          withoutTask: 1,
        });

        // Case 2 - Given: the title model fails; When: the first message is sent
        const callsBeforeFailure = titles.calls.length;
        harness.model.completeText(modelError());
        const failing = await api.createThread();

        expect(await api.send(failing.id, failingFirst)).toEqual({
          messageId: null,
        });

        // Then: after its one request the title stays empty and no ledger row is written
        // for it (the provider rejected it before any output), while the message itself was accepted and answered
        await titles.called(callsBeforeFailure + 1);

        await untilIdle(
          api,
          failing.id,
          (view) => view.entries.length === 2,
          'the answer despite the failed title',
        );

        expect((await api.getThread(failing.id)).title).toBeNull();

        expect(await ledgerCalls(harness, INT3.b.id)).toEqual({
          agentCalls: 2,
          withoutTask: 1,
        });

        // Case 3 - Given: the title model answers again; When: the next message is sent
        harness.model.completeText({ text: 'Failed then retried' });

        expect((await api.send(failing.id, failingSecond)).messageId).toEqual(
          expect.any(String),
        );

        // Then: the send retries the generation and the title is written
        await waitFor(
          () => api.getThread(failing.id),
          (summary) => summary.title === 'Failed then retried',
          'the retried title',
        );

        await untilIdle(
          api,
          failing.id,
          (view) => view.entries.length === 4,
          'the answer to the second message',
        );

        expect(await ledgerCalls(harness, INT3.b.id)).toEqual({
          agentCalls: 3,
          withoutTask: 2,
        });

        // Case 4 - Given: the title call is held; When: the first message is sent
        harness.model.completeText({
          text: 'Generated while renamed',
          latch: titleHeld,
        });

        const renamed = await api.createThread();

        expect(await api.send(renamed.id, renamedFirst)).toEqual({
          messageId: null,
        });

        // Then: the 202 came back while the title call is still held, and no title is written yet
        await titleHeld.reached();
        expect((await api.getThread(renamed.id)).title).toBeNull();

        // When: the user renames the conversation, then the title call answers
        expect((await api.renameThread(renamed.id, manualTitle)).title).toBe(
          manualTitle,
        );

        titleHeld.open();

        // Then: the generated title does not overwrite the user's; its call is still a ledger row
        await untilIdle(
          api,
          renamed.id,
          (view) => view.entries.length === 2,
          'the answer in the renamed conversation',
        );

        await waitFor(
          () => ledgerCalls(harness, INT3.b.id),
          (counts) => counts.withoutTask === 3,
          'the ledger row of the held title call',
        );

        expect((await api.getThread(renamed.id)).title).toBe(manualTitle);

        expect(await ledgerCalls(harness, INT3.b.id)).toEqual({
          agentCalls: 4,
          withoutTask: 3,
        });

        // Then: every title call was made from the conversation's first message, the next send's generation included;
        // the failing prompt appears once per generation
        expect(
          titles.calls
            .filter((call) => call.prompt.includes('INT-3 B'))
            .map((call) => call.prompt),
        ).toEqual([
          '<message>\nINT-3 B: first message of the titled conversation\n</message>',
          '<message>\nINT-3 B: first message whose title fails\n</message>',
          '<message>\nINT-3 B: first message whose title fails\n</message>',
          '<message>\nINT-3 B: first message renamed meanwhile\n</message>',
        ]);
      } finally {
        titleHeld.open();
        // The rest of the file expects the title of `beforeAll`.
        harness.model.completeText({ text: GENERATED_TITLE });
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "deleting a conversation with a working agent removes the agent for every route, stops its tool and model calls, and leaves the month's spend unchanged",
    async () => {
      // Given: the chat starts a reader whose read call is held on the fixture; the reader would read a
      // second trace next and the chat would answer its report
      const api = chatApi(harness.app, INT3.c);
      const task = 'INT-3 C: have the slow trace read';
      const readerTask = 'INT-3 C: read the slow trace';
      const controlTask = 'INT-3 C: a control conversation after the delete';
      const raceTask = 'INT-3 C: a first message racing the delete';
      const held = harness.fixtureLog.latch(FIXTURE_LATCHES.int3c);

      const chat = harness.model.script(
        { task },
        [
          { calls: [startAgent('trace reader', readerTask)] },
          { text: 'A reader is on it.' },
        ],
        { thereafter: { text: 'The reader reported.' } },
      );

      const reader = harness.model.script(
        { task: readerTask },
        [
          { calls: [{ tool: GET_TRACE, args: TRACE_INT3_C }] },
          { calls: [{ tool: GET_TRACE, args: TRACE_INT3_C_NEXT }] },
        ],
        { thereafter: { text: 'Both traces read.' } },
      );

      harness.model.script({ task: controlTask }, [
        { calls: [{ tool: GET_TRACE, args: TRACE_INT3_CONTROL }] },
        { text: 'Control done.' },
      ]);

      harness.model.script({ task: raceTask }, [], {
        thereafter: { text: 'Raced.' },
      });

      try {
        const thread = await api.createThread();
        await api.send(thread.id, task);
        await untilFixtureCall(TRACE_INT3_C, harness.fixtureLog.callLog);

        const working = await untilIdle(
          api,
          thread.id,
          (view) => view.entries.length === 4 && view.agents.length === 1,
          'the chat to answer while the reader works',
        );

        const readerId = agentNamed(working.agents, 'trace reader').agentId;

        await waitFor(
          () => api.getThread(thread.id),
          (summary) => summary.title === GENERATED_TITLE,
          'the title',
        );

        // 2 chat answers + 1 reader answer + 1 title call, each 1000 × 0.1 + 100 × 0.5 = 150 µUSD
        expect((await api.spend()).costUsd).toBeCloseTo(0.0006, 9);
        expect([chat.calls.length, reader.calls.length]).toEqual([2, 1]);

        // When: the conversation is deleted while the reader's call is held
        await api.deleteThread(thread.id);

        // Then: the reader answers every agent route exactly as a missing agent
        for (const route of AGENT_ROUTES) {
          await expectSameAsMissing(api, route, readerId, 'AGENT_NOT_FOUND');
        }

        // Then: the ledger rows stay: the month's spend did not fall
        expect((await api.spend()).costUsd).toBeCloseTo(0.0006, 9);

        // When: the held call is released and a control conversation of the same owner runs a whole turn
        // through the workers and the fixture
        held.release();
        const control = await api.createThread();
        await api.send(control.id, controlTask);

        await untilIdle(
          api,
          control.id,
          (view) => view.entries.length === 4,
          'the control conversation',
        );

        // Then: nothing of the deleted tree called a tool or the model after the delete
        expect(
          fixtureCallsOf(harness.fixtureLog.callLog, {
            tool: 'get_trace',
            args: TRACE_INT3_C,
          }),
        ).toHaveLength(1);

        expect(
          fixtureCallsOf(harness.fixtureLog.callLog, {
            tool: 'get_trace',
            args: TRACE_INT3_C_NEXT,
          }),
        ).toEqual([]);

        expect([chat.calls.length, reader.calls.length]).toEqual([2, 1]);

        // Case 2 - Given: an id without a first message; When: its first message and its delete start together
        const racing = await api.createThread();

        const [sent, deleted] = await Promise.all([
          api.raw('post', `/threads/${racing.id}/messages`, {
            text: raceTask,
            sendKey: randomUUID(),
          }),
          api.raw('delete', `/threads/${racing.id}`),
        ]);

        // Then: the first message is accepted either way; the delete ran after the root was created (204,
        // the conversation is gone) or found nothing to delete (404, the conversation is listed) — the
        // delete's answer and the list never disagree
        expect({ status: sent.status, body: sent.body as unknown }).toEqual({
          status: 202,
          body: { messageId: null },
        });

        expect({
          status: deleted.status,
          listed: (await api.listThreads()).threads.map(
            (summary) => summary.id,
          ),
        }).toEqual(
          deleted.status === 204
            ? { status: 204, listed: [control.id] }
            : { status: 404, listed: [racing.id, control.id] },
        );
      } finally {
        held.release();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "every route and the stream called as another user answer exactly as for a missing id, including the root id on agent routes, leak nothing of the owner's data, deliver none of the owner's notes or text parts, and change none of the owner's rows",
    async () => {
      // Given: A's conversation with a root, a reader whose call is held, a writer whose request is open,
      // and a finished deep agent run; B's own conversation with one finished agent
      const a = chatApi(harness.app, INT4.a);
      const b = chatApi(harness.app, INT4.b);
      const aTitle = 'INT-4 A: the secret thread';
      const aTask = 'INT-4 A: the secret task';
      const aQuestion = 'INT-4 A: the secret question';
      const readerTask = 'INT-4 A: reader assignment';
      const writerTask = 'INT-4 A: writer assignment';
      const answerTask = 'INT-4 A: answer assignment';
      const bTask = 'INT-4 B: own task';
      const bOwnTask = 'INT-4 B: own assignment';
      const writerParts = ['A part one, ', 'A part two, ', 'A part three.'];
      const readerHeld = harness.fixtureLog.latch(FIXTURE_LATCHES.int4);
      const bOwnHeld = createLatch();

      harness.model.script(
        { task: aTask },
        [
          {
            calls: [
              startAgent('A reader', readerTask),
              startAgent('A writer', writerTask),
            ],
          },
          { calls: [{ tool: START_DEEP_AGENT, args: briefArgs(aQuestion) }] },
        ],
        { thereafter: { text: 'A noted.' } },
      );

      harness.model.script(
        { task: readerTask },
        [{ calls: [{ tool: GET_TRACE, args: TRACE_INT4 }] }],
        {
          thereafter: { text: 'Reader done.' },
        },
      );

      harness.model.script(
        { task: writerTask },
        [
          { calls: [{ tool: CREATE_INCIDENT_NOTE, args: NOTE_INT4 }] },
          { text: writerParts },
        ],
        { thereafter: { text: 'Writer noted.' } },
      );

      harness.model.script(
        { task: briefTask(aQuestion) },
        [{ calls: [delegate(ANSWER_STEP, answerTask)] }],
        { thereafter: { text: 'Run done.' } },
      );

      harness.model.script({ task: subagentTask(aQuestion, answerTask) }, [], {
        thereafter: { text: 'A answer.' },
      });

      harness.model.script(
        { task: bTask },
        [
          { calls: [startAgent('B own', bOwnTask)] },
          { text: 'B started one.' },
        ],
        { thereafter: { text: 'B noted.' } },
      );

      harness.model.script({ task: bOwnTask }, [
        { text: 'B own done.', latch: bOwnHeld },
      ]);

      const aNextTask = 'INT-4 A: the next thread';

      harness.model.script({ task: aNextTask }, [], {
        thereafter: { text: 'Noted.' },
      });

      const streams: SseStream[] = [];

      try {
        const aThread = await a.createThread();
        await a.send(aThread.id, aTask);
        await a.renameThread(aThread.id, aTitle);

        const briefOpen = await waitFor(
          () => a.history(aThread.id),
          (view) =>
            view.agents.length === 2 &&
            view.decisions.some(
              (decision) =>
                decision.kind === AGENTS_BRIEF_CONFIRMATION &&
                decision.status === 'open',
            ),
          "A's agents and brief",
        );

        const aBrief = briefOpen.decisions.find(
          (decision) => decision.kind === AGENTS_BRIEF_CONFIRMATION,
        );

        if (aBrief === undefined) throw new Error('no brief of A');

        expect(await a.decide(aBrief.decisionId, { approve: true })).toEqual({
          outcome: 'resolved',
        });

        await untilFixtureCall(TRACE_INT4, harness.fixtureLog.callLog);

        // A's tree is still: the run reported and the chat answered, the reader is held, the writer waits
        const aSettled = await untilIdle(
          a,
          aThread.id,
          (view) =>
            view.pending.length === 0 &&
            linesOf(view.entries).includes(
              `child_report: ${aQuestion} completed`,
            ) &&
            view.entries.at(-1)?.kind === 'model_answer' &&
            view.decisions.some(
              (decision) =>
                decision.tool === 'create_incident_note' &&
                decision.status === 'open',
            ),
          "A's tree to settle",
        );

        const aRoot = aSettled.chat.rootAgentId;
        const readerId = agentNamed(aSettled.agents, 'A reader').agentId;
        const writerId = agentNamed(aSettled.agents, 'A writer').agentId;
        const deepAgentId = agentNamed(aSettled.agents, aQuestion).agentId;
        const aTreeIds = [aRoot, ...treeIds(aSettled.agents)];

        const aRequest = aSettled.decisions.find(
          (decision) => decision.tool === 'create_incident_note',
        );

        if (aRequest === undefined) throw new Error("no request of A's writer");

        const bThread = await b.createThread();
        await b.send(bThread.id, bTask);
        await bOwnHeld.reached();

        await untilIdle(
          b,
          bThread.id,
          (view) =>
            linesOf(view.entries).includes('model_answer: B started one. []'),
          "B's chat",
        );

        bOwnHeld.open();

        await untilIdle(
          b,
          bThread.id,
          (view) =>
            view.pending.length === 0 &&
            linesOf(view.entries).includes('child_report: B own completed') &&
            view.entries.at(-1)?.kind === 'model_answer',
          "B's agent to report",
        );

        await waitFor(
          () => b.getThread(bThread.id),
          (summary) => summary.title === GENERATED_TITLE,
          "B's title",
        );

        // Given: B's streams on A's thread, on A's writer and on B's own thread; A's own stream on the writer (control)
        const bOnAThread = await openStream(
          harness.app,
          INT4.b,
          `thread:${aThread.id}`,
        );

        streams.push(bOnAThread);

        const bOnAWriter = await openStream(
          harness.app,
          INT4.b,
          `agent:${writerId}`,
        );

        streams.push(bOnAWriter);

        const bOnOwn = await openStream(
          harness.app,
          INT4.b,
          `thread:${bThread.id}`,
        );

        streams.push(bOnOwn);

        const aControl = await openStream(
          harness.app,
          INT4.a,
          `agent:${writerId}`,
        );

        streams.push(aControl);
        for (const stream of streams) await stream.next('ready');
        const before = await treeSnapshot(harness, aThread.id, aRoot);

        // A request from B must not reveal that A's conversation exists.
        for (const route of THREAD_ROUTES) {
          await expectSameAsMissing(b, route, aThread.id, 'THREAD_NOT_FOUND');
        }

        // A send to an id that exists for nobody is a first message; A's id is taken, and not by B's conversation
        expect(
          await expectError(
            b.raw('post', `/threads/${aThread.id}/messages`, {
              text: "INT-4: a message into someone else's conversation",
              sendKey: randomUUID(),
            }),
            404,
          ),
        ).toEqual(THREAD_NOT_FOUND_BODY);

        for (const agentId of [readerId, aRoot]) {
          for (const route of AGENT_ROUTES) {
            await expectSameAsMissing(b, route, agentId, 'AGENT_NOT_FOUND');
          }
        }

        await expectSameAsMissing(
          b,
          { method: 'get', path: (id) => `/agents/${id}/run` },
          deepAgentId,
          'AGENT_NOT_FOUND',
        );

        // The tasks route is not among AGENT_ROUTES: it answers the owner for the root too, as the root keeps its own list
        for (const agentId of [readerId, aRoot]) {
          await expectSameAsMissing(
            b,
            { method: 'get', path: (id) => `/agents/${id}/tasks` },
            agentId,
            'AGENT_NOT_FOUND',
          );
        }

        for (const approve of [true, false]) {
          await expectSameAsMissing(
            b,
            {
              method: 'post',
              path: (id) => `/decisions/${id}`,
              body: { approve },
            },
            aRequest.decisionId,
            'DECISION_NOT_FOUND',
          );
        }

        // When / Then: the conversation's ROOT is not an agent even for its owner
        for (const route of AGENT_ROUTES) {
          await expectSameAsMissing(a, route, aRoot, 'AGENT_NOT_FOUND');
        }

        // Then: B's reads hold only B's conversation and money; none of A's request is counted
        expect(
          (await b.listThreads()).threads.map((summary) => summary.id),
        ).toEqual([bThread.id]);

        expect(await b.awaiting()).toEqual({ count: 0 });
        // 3 chat answers + 1 agent answer + 1 title call, each 1000 × 0.1 + 100 × 0.5 = 150 µUSD
        expect((await b.spend()).costUsd).toBeCloseTo(0.00075, 9);

        // Then: nothing of A's changed; A's request is still open
        expect(await treeSnapshot(harness, aThread.id, aRoot)).toEqual(before);
        expect(await a.awaiting()).toEqual({ count: 1 });

        // When: A approves the request; the writer writes its note and answers in three text parts
        expect(await a.decide(aRequest.decisionId, { approve: true })).toEqual({
          outcome: 'resolved',
        });

        await waitFor(
          () =>
            fixtureCallsOf(harness.fixtureLog.callLog, {
              tool: 'create_incident_note',
              args: NOTE_INT4,
            }),
          (calls) => calls.length === 1,
          "A's note on the fixture",
        );

        await aControl.until(
          (events) =>
            textDeltasOf(events)
              .map((delta) => delta.text)
              .join('') === writerParts.join(''),
          "the writer's text parts on A's stream",
        );

        await aControl.until(
          (events) => events.some((event) => isChangeOf(event, aThread.id)),
          "a note of A's thread on A's stream",
        );

        expect(
          new Set(deltasOf(aControl.events).map((delta) => delta.agentId)),
        ).toEqual(new Set([writerId]));

        await untilIdle(
          a,
          aThread.id,
          (view) =>
            view.pending.length === 0 &&
            agentNamed(view.agents, 'A writer').status === 'completed' &&
            linesOf(view.entries).includes(
              'child_report: A writer completed',
            ) &&
            view.entries.at(-1)?.kind === 'model_answer',
          "A's chat after the writer's report",
        );

        // When: B writes in its own conversation (its note comes after every signal of A's: the hub handles them in order)
        await b.send(bThread.id, 'INT-4 B: still here');

        await bOnOwn.until(
          (events) => events.some((event) => isChangeOf(event, bThread.id)),
          "a note of B's own thread",
        );

        // Then: B's streams started with `ready` and carried no note of A's thread and no part of A's agents
        for (const stream of [bOnAThread, bOnAWriter, bOnOwn]) {
          expect(stream.events[0]?.type).toBe('ready');

          expect(
            stream.events.filter((event) => isChangeOf(event, aThread.id)),
          ).toEqual([]);

          expect(
            deltasOf(stream.events).filter((delta) =>
              aTreeIds.includes(delta.agentId),
            ),
          ).toEqual([]);
        }

        // Then: A still reads its conversation and its agent in full
        const aView = await a.history(aThread.id);

        expect([
          aView.thread.title,
          aView.chat.rootAgentId,
          linesOf(aView.entries)[0],
        ]).toEqual([aTitle, aRoot, `task: ${aTask}`]);

        expect(
          aView.decisions.find(
            (decision) => decision.decisionId === aRequest.decisionId,
          )?.status,
        ).toBe('resolved');

        const readerPage = await a.agentPage(readerId);

        expect([
          readerPage.agent.threadId,
          linesOf(readerPage.entries)[0],
        ]).toEqual([aThread.id, `task: ${readerTask}`]);

        // When: A deletes the conversation and B sends a first message with its id
        await a.deleteThread(aThread.id);
        const aAfterDelete = await openStream(harness.app, INT4.a);
        streams.push(aAfterDelete);
        await aAfterDelete.next('ready');

        const bToDeleted = await b.raw(
          'post',
          `/threads/${aThread.id}/messages`,
          {
            text: "INT-4 B: a first message with A's deleted id",
            sendKey: randomUUID(),
          },
        );

        // Then: B gets the constant 404 and the id stays A's deleted conversation: no row of B's was created
        expect({
          status: bToDeleted.status,
          body: bToDeleted.body as unknown,
        }).toEqual({
          status: 404,
          body: THREAD_NOT_FOUND_BODY,
        });

        expect(
          (
            await harness.pool.query(
              `SELECT c.owner_id, t.deleted_at IS NOT NULL AS deleted
                 FROM app.conversations c JOIN app.runtime_tasks t ON t.task_id = c.id WHERE c.id = $1`,
              [aThread.id],
            )
          ).rows,
        ).toEqual([{ owner_id: INT4.a.id, deleted: true }]);

        // Then: A's stream gets no note of the deleted id but A's own `deleted` event (A's own later note comes after any: the hub handles signals in order)
        const aNext = await a.createThread();
        await a.send(aNext.id, aNextTask);

        await aAfterDelete.until(
          (events) => events.some((event) => isChangeOf(event, aNext.id)),
          "a note of A's next thread",
        );

        expect(
          aAfterDelete.events
            .filter((event) => isChangeOf(event, aThread.id))
            .map((event) => (event.data as { kind: string }).kind)
            .filter((kind) => kind !== 'deleted'),
        ).toEqual([]);
      } finally {
        readerHeld.release();
        bOwnHeld.open();
        for (const stream of streams) stream.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '«allow in this conversation» sends the same pair without a card, other tools and the fork still ask, a non-MCP card refuses the third answer',
    async () => {
      const anna = chatApi(harness.app, UC9.anna);
      const boris = chatApi(harness.app, UC9.boris);
      const task = 'UC-9: file the incident notes';
      const forkTask = 'UC-9: file the note in the fork too';
      const question = 'UC-9: why were the notes needed?';
      const noteCode = `await callTool(${JSON.stringify(CREATE_INCIDENT_NOTE)}, ${JSON.stringify(NOTE_UC9_CODE)}); return "sent";`;

      const chat = harness.model.script(
        { task },
        [
          { calls: [{ tool: CREATE_INCIDENT_NOTE, args: NOTE_UC9_FIRST }] },
          { calls: [{ tool: CREATE_INCIDENT_NOTE, args: NOTE_UC9_SECOND }] },
          {
            calls: [
              {
                tool: 'run_code',
                args: {
                  description: 'UC-9: a note by code',
                  class: 'write',
                  script: noteCode,
                },
              },
            ],
          },
          { calls: [{ tool: START_DEEP_AGENT, args: briefArgs(question) }] },
        ],
        { thereafter: { text: 'UC-9: the notes are filed.' } },
      );

      harness.model.script(
        { task: forkTask },
        [{ calls: [{ tool: CREATE_INCIDENT_NOTE, args: NOTE_UC9_FORK }] }],
        { thereafter: { text: 'UC-9: not in the fork, then.' } },
      );

      const openDecision = async (threadId: string, what: string) => {
        const view = await waitFor(
          () => anna.history(threadId),
          (seen) => seen.decisions.some((one) => one.status === 'open'),
          what,
        );

        const open = view.decisions.find((one) => one.status === 'open');
        if (open === undefined) throw new Error(`no open decision: ${what}`);

        return open;
      };

      const statusOf = async (threadId: string, decisionId: string) =>
        (await anna.history(threadId)).decisions.find(
          (one) => one.decisionId === decisionId,
        )?.status;

      const notesSent = (args: Readonly<Record<string, unknown>>) =>
        fixtureCallsOf(harness.fixtureLog.callLog, {
          tool: 'create_incident_note',
          args,
        });

      const thread = await anna.createThread();
      await anna.send(thread.id, task);

      // The first card of the pair: the third answer with a rejection is a schema error, and the card stays open
      const first = await openDecision(thread.id, 'the card of the first note');

      expect(first).toMatchObject({
        kind: AGENTS_TOOL_CONFIRMATION,
        server: BACKOFFICE_SERVER,
        tool: 'create_incident_note',
      });

      expect(
        (
          await expectError(
            anna.raw('post', `/decisions/${first.decisionId}`, {
              approve: false,
              allowInConversation: true,
            }),
            400,
          )
        ).errorCode,
      ).toBe('VALIDATION_FAILED');

      // Boris's third answer on Anna's card answers as a missing decision and changes nothing
      expect(
        (
          await expectError(
            boris.raw('post', `/decisions/${first.decisionId}`, {
              approve: true,
              allowInConversation: true,
            }),
            404,
          )
        ).errorCode,
      ).toBe('DECISION_NOT_FOUND');

      expect(await statusOf(thread.id, first.decisionId)).toBe('open');
      expect(notesSent(NOTE_UC9_FIRST)).toEqual([]);

      // Anna allows the pair in this conversation: this call and the next one of the same pair go, the second without a card
      expect(
        await anna.decide(first.decisionId, {
          approve: true,
          allowInConversation: true,
        }),
      ).toEqual({ outcome: 'resolved' });

      // The next card is `run_code`'s: another tool asks, and a third answer on it is 400 with the card still open
      const code = await openDecision(thread.id, 'the card of run_code');
      expect(code).toMatchObject({ tool: 'run_code', server: null });

      expect(
        (
          await expectError(
            anna.raw('post', `/decisions/${code.decisionId}`, {
              approve: true,
              allowInConversation: true,
            }),
            400,
          )
        ).errorCode,
      ).toBe('VALIDATION_FAILED');

      expect(await statusOf(thread.id, code.decisionId)).toBe('open');
      await anna.decide(code.decisionId, { approve: false });

      // The brief's card refuses the third answer too
      const brief = await openDecision(thread.id, 'the brief');
      expect(brief.kind).toBe(AGENTS_BRIEF_CONFIRMATION);

      expect(
        (
          await expectError(
            anna.raw('post', `/decisions/${brief.decisionId}`, {
              approve: true,
              allowInConversation: true,
            }),
            400,
          )
        ).errorCode,
      ).toBe('VALIDATION_FAILED');

      expect(await statusOf(thread.id, brief.decisionId)).toBe('open');
      await anna.decide(brief.decisionId, { approve: false });
      await chat.called(5);

      const done = await untilIdle(
        anna,
        thread.id,
        (view) =>
          linesOf(view.entries).at(-1) ===
          'model_answer: UC-9: the notes are filed. []',
        'the answer after the decisions',
      );

      // Then: both notes of the pair went once each, the note by code never; both decisions carry the conversation's grant
      expect(notesSent(NOTE_UC9_FIRST)).toHaveLength(1);
      expect(notesSent(NOTE_UC9_SECOND)).toHaveLength(1);
      expect(notesSent(NOTE_UC9_CODE)).toEqual([]);
      expect(done.agents).toEqual([]);

      expect(done.decisions.map((one) => [one.tool, one.status])).toEqual([
        ['create_incident_note', 'resolved'],
        ['run_code', 'resolved'],
        [START_DEEP_AGENT, 'resolved'],
      ]);

      expect(done.decisions[0]?.resolution).toEqual({
        approve: true,
        args: NOTE_UC9_FIRST,
        allowInConversation: true,
      });

      expect(done.decisions[1]?.resolution).not.toHaveProperty(
        'allowInConversation',
      );

      expect(await decisionGrants(harness, thread.id)).toEqual([
        [true, { kind: 'conversation' }],
        [true, { kind: 'conversation' }],
        [false, null],
        [false, null],
      ]);

      expect(await grantedTools(harness, thread.id)).toEqual([
        { server: BACKOFFICE_SERVER, tool: 'create_incident_note' },
      ]);

      // A fork starts without the permission: the same pair asks there
      const fork = await expectBody(
        anna.raw('post', `/threads/${thread.id}/fork`),
        201,
        ThreadSummarySchema,
      );

      expect(await grantedTools(harness, fork.id)).toEqual([]);
      await anna.send(fork.id, forkTask);
      const forkCard = await openDecision(fork.id, 'the card in the fork');

      expect(forkCard).toMatchObject({
        server: BACKOFFICE_SERVER,
        tool: 'create_incident_note',
        args: NOTE_UC9_FORK,
      });

      expect(notesSent(NOTE_UC9_FORK)).toEqual([]);
      await anna.decide(forkCard.decisionId, { approve: false });

      await untilIdle(
        anna,
        fork.id,
        (view) =>
          linesOf(view.entries).at(-1) ===
          'model_answer: UC-9: not in the fork, then. []',
        "the fork's answer",
      );

      expect(notesSent(NOTE_UC9_FORK)).toEqual([]);

      expect(await grantedTools(harness, thread.id)).toEqual([
        { server: BACKOFFICE_SERVER, tool: 'create_incident_note' },
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});
