// custom-agents / runtime - API integration skeletons (the real AppModule + real Postgres + real library, workers on, scripted model)
// Design Doc: docs/features/custom-agents/design-runtime.md (v1.1), Test Strategy UC-1..UC-4, UC-8..UC-11, UC-E1, UC-E2, UC-E5, Flows 1 and 3;
//   PRD: docs/features/custom-agents/prd.md FR-12..FR-19 (AC-12.1 .. AC-19.1). Depends on design-library.md; its skeletons
//   (apps/api/test/custom-agents-library.int.e2e-spec.ts) own visibility, versions, sharing, copy and audit of records and are NOT repeated.
// Generated: 2026-11-17
// Part: runtime. Files of the part (one budget, counted here):
//   - packages/agents/test/custom-agents-runtime.int.e2e-spec.ts     INT-1  the start procedure and the snapshot (library double)
//     (its INT-2 A row: a deep agent run on one copy of its team; the former INT-2 of `packages/workflows` moved there)
//   - apps/api/test/custom-agents-runtime.int.e2e-spec.ts (this file) INT-3  the chat path over the REAL library
// Test Type: Integration. Run with `pnpm --filter api test:e2e` (`vitest.config.e2e.ts`, `*.e2e-spec.ts`), never in the default `vitest run`.
//
// Budget Used: 3/3 integration skeletons for the part (INT-1 .. INT-3), 0/1-2 E2E. The draft tool and its INT-4 are gone with the drafts
//   (deep-agents agent-types): the chat's door into the library is proven by apps/api/test/deep-agents-agent-types.int.e2e-spec.ts INT-1.
//   0 E2E: the journey a user notices first (write in chat -> a colleague's agent starts -> the run is labelled) crosses the web part's screens and
//   there is no browser E2E tool in the repo; its API half is INT-3 over real HTTP. A child-process kill row would repeat runtime E2E-1.
//
// Harness (follows apps/api/test/support/* and agent-platform-chat.int.e2e-spec.ts):
//   `createTestApp({ workers: true, mcpServers? })` with the run's provider and default chat model of `useRunModels` - the real AppModule with the REAL `LibraryService` behind the
//   `RecordLibrary` port, the real `AccessService`, `IdentityDirectory` and `AuditLog`; the scripted `ModelClient` (`AGENT_TURN_CLIENT`) is the
//   only double. No library double here: this level exists to prove that the real library is what the chat and the starts ask, for the
//   right person. Employees: `createEmployee` + sessions, the administrator `seedSuperAdmin`; roles, membership, models and servers through the
//   existing admin routes (`allowRole`, `POST /api/admin/roles`, `PUT /api/admin/users/:id/roles/:roleId`); records through
//   `POST /api/library`, a plugin (`shareThroughPlugin`: copy, release, `PUT .../audience`, `PUT .../enabled`), the panel routes. Every row uses its own employees, roles and records (run-suffixed names), no
//   check of a global list; `afterAll` deletes the run's rows. Responses are parsed with the schemas of `@overture-os/contracts`
//   (`ConversationView`, `AgentView`, `ApiErrorSchema`). The scripted model is keyed by the task (the latest user message the
//   call sees, a chip line included) and a recorder in front of it keeps each call's instructions and tool descriptions; "the chat's list" is
//   read from the recorded root call (the `start_agent` / `start_deep_agent` descriptions). One recorder serves every boot of the file.
//   Support the implementation tasks add (not skeletons): `test/support/library.ts` already named by the library file (`createRecord`, `putRecord`,
//   `shareThroughPlugin`); `createTestApp` gets no new option - a second boot over the same database is a
//   second `createTestApp()` after the first one's `close()`.
//
// Proven elsewhere, not repeated here (one test at the lowest level that catches the defect; `provenAt: unit` = a table next to the code,
//   named for the plan, never a second proof in this file):
//   - `packages/agents/src/start/resolve-start.spec.ts`: ONE table, start kind (builtin key, record by number, executor, fork, restart of
//       executor/fork/record) x outcome - AC-14.1, AC-14.3 (rows `record_unavailable`: missing, not visible, wrong kind), AC-14.4
//       (`model_not_connected`, `model_not_allowed` with the model's number), DC-3 (which source each kind uses), DC-4, DC-5; the library and
//       the access gate are the doubles.
//   - `packages/agents/src/tools/agents/tool-gate.spec.ts` (new rows of the existing table): UC-E4 - `run_limit`, `not_allowed` for a name outside the
//       team, `not_allowed` for a fork at a coordinator, `not_allowed` for the wrong kind or a record outside the launch set, root launch set =
//       records the chat may offer (AC-15.2 rule half).
//   - `packages/agents/src/chat-listing.spec.ts`: UC-7 - own first and marked, a colleague's with the author, no colleague's record with the
//       switch off, over the budget every name stays and descriptions vanish first from the records launched least (AC-15.3, AC-15.5, AC-15.7
//       rule half). The choice between same-named records by the model is a manual run (Success Criteria of the PRD).
//   - `packages/agents/src/agent/tool-declaration.spec.ts`: UC-E6 - `start_deep_agent` only for a session without a parent;
//       a child, a subagent and a deep agent do not get it (AC-18.4).
//   - `packages/agents/src/start/snapshot-definition.spec.ts`: the one pure function snapshot -> definition for a model call (prompt, tools,
//       servers, turn limit; coordinator: shared text + rules + team lines, no `finalExecutor` -> the coordinator's text ends the turn) and
//       workflow content -> coordinator snapshot.
//   - `apps/api/src/chat/conversation-view.spec.ts` (existing, new rows): `origin` (author, executor), `firstRun`, the chip in `user_message`,
//       `refusalDetail` with the model's number - AC-17.1 (mapping half).
//   - existing and rewritten by the implementation tasks, not new: agents INT-3 row A (a tool of a server the runner has no right on never reaches
//       it, with either account - AC-14.2), workflows INT-1..INT-3 (brief, run to the report, final-step rule), runtime E2E-1 (restart).
//
// `provenAt: not automated`:
//   - AC-19.1 (the one-time erase migration, UC-12): a destructive one-shot that a PoC runs once; the repo's migration test has no data-bearing
//       row and building a partial-migration harness costs more than the single run it would guard. It is checked once by hand on a copy of the
//       dev database before release (conversations, tasks, sessions gone; employees, roles, grants, the monthly token ledger, library records
//       unchanged). If the owner wants it automated, it is one more row of `packages/db/test/migrations.e2e-spec.ts` - an escalation, not spent here.
//   - AC-15.5, AC-15.7 (which of two same-named records the model picks) and AC-18.3 second half (the chat answers a request to share with text
//       and the "Share" button): a judgement of the chat record's prompt, the manual run of the PRD's Success Criteria.
//   - UC-N1 (a hundred visible records, NFR-04): an on-demand script like `test/verify/*.verify.ts`, not the suite.
//
// acProof (the one proof of every criterion; `rule` = the unit table above; INT-1/INT-2 are in the sibling files):
//   AC-12.1 INT-3 · AC-12.2 unit (library delete rule, row to add) · AC-12.3 INT-3 (the seeded `deep-research` starts) + rewritten workflows INT-2 ·
//   AC-12.4 INT-3 · AC-12.5 INT-3 (the list of an employee outside SRE) ·
//   AC-13.1 INT-1 · AC-13.2 INT-1 · AC-13.3 INT-1 · AC-13.4 INT-2 ·
//   AC-14.1 INT-1 + INT-3 (real roles) · AC-14.2 existing agents INT-3 row A · AC-14.3 INT-1 + row "invisible" of data-model-agents.int.e2e-spec.ts (real library) · AC-14.4 INT-1 + INT-3 (the route answers 409) ·
//   AC-15.1 INT-3 · AC-15.2 INT-3 · AC-15.3 unit · AC-15.5 unit + not automated · AC-15.6 INT-3 · AC-15.7 unit + not automated ·
//   AC-16.1 INT-2 · AC-16.2 INT-2 · AC-16.3 INT-2 · AC-16.4 INT-2 · AC-16.5 unit (library `WorkflowContentSchema`, design-library) · AC-16.6 unit + INT-2 ·
//   AC-17.1 INT-3 (+ unit mapping) · AC-18.4 unit · AC-19.1 not automated. AC-15.4, AC-18.1..AC-18.3, AC-18.5 (the draft tool) are
//   replaced by the record tools of deep-agents agent-types.

import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  createScriptedModel,
  DEFAULT_USAGE,
  type ScriptedModel,
  type ScriptedReply,
  type ScriptedToolCall,
  employeeText,
  withoutStateMessage,
} from '@overture-os/agents/testing';
import {
  AGENTS_BRIEF_CONFIRMATION,
  RecordDetailSchema,
  StartRefusedErrorSchema,
  type AgentNode,
  type ApiError,
  type ConversationView,
  type HistoryEntry,
  type RecordDetail,
} from '@overture-os/contracts';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { waitFor } from '@overture-os/db/testing';
import {
  addModel,
  allowRole,
  grantTo,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  type RunRole,
  useRunModels,
} from './support/access';
import { type ChatApi, chatApi, expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  agentBody,
  BUILTIN,
  createRecord,
  pointBuiltinsAt,
  recordName,
  listedNameOf,
  setPluginEnabled,
  setRoleRights,
  shareThroughPlugin,
} from './support/library';
import {
  apiRequest,
  createEmployee,
  seedSuperAdmin,
  type Session,
} from './support/session';

/** Bound of one test. */
const TEST_TIMEOUT_MS = 300_000;

/** The platform's default chat model while the file runs (`useRunModels`) and the model of the built-in records (`pointBuiltinsAt`): the chat runs on it. */
const DEFAULT_MODEL = runModel('haiku');
/** The model of Anya's agent R (INT-3 B): allowed through SRE only, so a personal deny takes it from Anya alone. */
const R_MODEL = runModel('sonnet');
/** The title every first message gets (the text script of `beforeAll`). */
const TITLE = 'Runtime title';
/** The answer of a call no script names: a child's report reaching a root, a call past a script's replies. */
const UNSCRIPTED_ANSWER = 'Accepted.';

const START_AGENT = 'start_agent';
const START_DEEP_AGENT = 'start_deep_agent';

// ---------------------------------------------------------------------------------------------------------------
// The model double: the scripted model of `@overture-os/agents/testing` behind a recorder of what each call offered
// ---------------------------------------------------------------------------------------------------------------

type TurnClient = ScriptedModel['turnClient'];
type TurnCall = Parameters<TurnClient['streamTurn']>[0];
type TurnGeneration = Awaited<ReturnType<TurnClient['streamTurn']>>;

/** One agent call as the tests read it: the run's name, its instructions, its latest user message and its tools. */
interface ModelCall {
  /** The definition name: the record name in the run's snapshot. */
  readonly agentName: string;
  readonly instructions: string;
  /** The task or the employee's message the call answers (a chip line included). */
  readonly lastUser: string | undefined;
  /** Each offered tool's description by name: at a root, the chat listing (KD-4). */
  readonly tools: ReadonlyMap<string, string>;
}

function modelCallOf(call: TurnCall): ModelCall {
  // The state message a model step's call ends with is not the message the call answers (context-compaction KD-6).
  const lastUser = [...withoutStateMessage(call.messages).messages]
    .reverse()
    .find((message) => message.role === 'user');
  return {
    agentName: call.agentName,
    instructions: call.instructions,
    lastUser:
      lastUser?.role === 'user' ? employeeText(lastUser.content) : undefined,
    tools: new Map(call.tools.map((tool) => [tool.name, tool.description])),
  };
}

/** The scripted double's refusal of a call no script answers (`createScriptedModel`). */
function isUnscripted(error: unknown): boolean {
  return (
    error instanceof Error &&
    /^No script answers|has no answer for call/.test(error.message)
  );
}

/**
 * The scripted model of every boot of the file, so scripts outlive a reboot: the double of the package, whose
 * recorded calls carry no tool descriptions and no instructions, behind a recorder of both. A call no script
 * answers gets {@link UNSCRIPTED_ANSWER}: a row scripts the calls it asserts on, not every report.
 */
function recordingModel(): { model: ScriptedModel; calls: ModelCall[] } {
  const scripted = createScriptedModel();
  const calls: ModelCall[] = [];
  const turnClient: TurnClient = {
    async streamTurn(call, options): Promise<TurnGeneration> {
      if (call.purpose === 'complete_text') {
        return scripted.turnClient.streamTurn(call, options);
      }
      calls.push(modelCallOf(call));
      try {
        return await scripted.turnClient.streamTurn(call, options);
      } catch (error) {
        if (!isUnscripted(error)) throw error;
        return {
          finishReason: 'stop',
          text: UNSCRIPTED_ANSWER,
          toolCalls: [],
          reasoning: [],
          usage: DEFAULT_USAGE,
        };
      }
    },
  };
  return { model: { ...scripted, turnClient }, calls };
}

const recorder = recordingModel();

/** The calls that answer `text`: the task or message the model saw last. */
function callsFor(text: string): ModelCall[] {
  return recorder.calls.filter((call) => call.lastUser === text);
}

function firstCallFor(text: string): ModelCall {
  const [call] = callsFor(text);
  if (call === undefined) throw new Error(`No model call answered "${text}"`);
  return call;
}

/**
 * The listing lines of a root tool's description without the record descriptions: `<name> (<whose>)`
 * (chat-listing.ts), so a description dropped over the budget changes nothing here.
 */
function listingHeads(call: ModelCall, tool: string): string[] {
  const description = call.tools.get(tool);
  if (description === undefined) {
    throw new Error(`The call of ${call.agentName} offers no ${tool}`);
  }
  return description
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).split(' — ')[0] ?? '');
}

/** The employee's message as the root's model reads it with a record chip (model-step.ts `withChip`). */
function chipText(
  text: string,
  record: { kind: string; id: string; name: string },
): string {
  return `${text}\n\n[The employee chose a record: ${record.kind} ${record.id} "${record.name}"]`;
}

function scriptTask(text: string, replies: readonly ScriptedReply[]): void {
  recorder.model.script({ task: text }, replies);
}

function startAgent(
  description: string,
  prompt: string,
  agent: string,
): ScriptedToolCall {
  return { tool: START_AGENT, args: { agent, description, prompt } };
}

/** `start_deep_agent` of the research deep agent of the built-in rows migration. */
function startResearch(question: string): ScriptedToolCall {
  return {
    tool: START_DEEP_AGENT,
    args: {
      deepAgent: BUILTIN.deepResearch.name,
      question,
      boundaries: '',
      result: '',
    },
  };
}

/** The deep agent's task: the brief as `start_deep_agent` writes it. */
function briefTask(question: string): string {
  return JSON.stringify({ question, boundaries: '', result: '' });
}

// ---------------------------------------------------------------------------------------------------------------
// The app of the current boot and the file's rows
// ---------------------------------------------------------------------------------------------------------------

let harness: TestApp;
let admin: Session;
/** Gives the built-in records back their models; run in `afterAll` before the run's rows go. */
let restoreBuiltins: (() => Promise<void>) | undefined;
/** Gives the platform back its default models (`useRunModels`); run in `afterAll` before the run's rows go. */
let restoreModels: (() => Promise<void>) | undefined;
/** What this file created; `afterAll` deletes exactly these rows (an employee's records and grants go with him). */
const made = { users: [] as string[], roles: [] as string[] };

/** The app of the file, as the restore of `pointBuiltinsAt` and a `ChatApi` reach it. */
const liveApp = new Proxy({} as INestApplication<App>, {
  get(_target, property) {
    const value: unknown = Reflect.get(harness.app, property);
    return typeof value === 'function'
      ? (value as (...args: unknown[]) => unknown).bind(harness.app)
      : value;
  },
});

function boot(): Promise<TestApp> {
  return createTestApp({
    workers: true,
    model: recorder.model,
  });
}

function api(session: Session): ChatApi {
  return chatApi(liveApp, session);
}

/** A role of the run (`allowRole`, no servers), remembered for the cleanup; `name` is unique in the file. */
async function newRole(
  name: string,
  models: readonly string[],
): Promise<RunRole> {
  const role = await allowRole(liveApp, admin, { name, models, servers: [] });
  made.roles.push(role.id);
  return role;
}

/** An employee of the run with the display `name`, put into `roles`, remembered for the cleanup. */
async function newEmployee(
  name: string,
  roles: readonly RunRole[],
): Promise<Session> {
  const session = await createEmployee(liveApp, admin, { name });
  made.users.push(session.id);
  for (const role of roles) await role.add(session);
  return session;
}

/** A personal right of the employee on `model`, or a personal deny. */
async function personalModel(
  employee: Session,
  effect: 'allow' | 'deny',
  model: string,
): Promise<void> {
  await grantTo(
    liveApp,
    admin,
    { userId: employee.id },
    { effect, target: { kind: 'model', model } },
  );
}

/** `GET /api/admin/library/:id`. */
function panelRecord(id: string): Promise<RecordDetail> {
  return expectBody(
    apiRequest(liveApp, admin, 'get', `/admin/library/${id}`),
    200,
    RecordDetailSchema,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------------------------------------------

/** A new conversation of the employee with its first message sent. */
async function firstMessage(session: Session, text: string): Promise<string> {
  const { id } = await api(session).createThread();
  await api(session).send(id, text);
  return id;
}

/** Waits until the chat of the conversation is free, nothing waits in its queue and the view satisfies `done`. */
function untilIdle(
  session: Session,
  threadId: string,
  done: (view: ConversationView) => boolean,
  what: string,
): Promise<ConversationView> {
  return waitFor(
    () => api(session).history(threadId),
    (view) =>
      view.chat.status === 'idle' && view.pending.length === 0 && done(view),
    what,
  );
}

/** Waits until the root has answered `text` and is free again. */
function untilAnswered(
  session: Session,
  threadId: string,
  text: string,
): Promise<ConversationView> {
  return untilIdle(
    session,
    threadId,
    (view) =>
      view.entries.some(
        (entry) => entry.kind === 'model_answer' && entry.content.text === text,
      ),
    `the answer "${text}"`,
  );
}

function treeOf(nodes: readonly AgentNode[]): AgentNode[] {
  return nodes.flatMap((node) => [node, ...treeOf(node.children)]);
}

function agentNamed(view: ConversationView, description: string): AgentNode {
  const found = treeOf(view.agents).find(
    (node) => node.description === description,
  );
  if (found === undefined) {
    throw new Error(
      `No agent "${description}" in ${view.thread.id}: [${treeOf(view.agents)
        .map((node) => node.description)
        .join(', ')}]`,
    );
  }
  return found;
}

/** Waits until the conversation holds the agent `description` and it satisfies `done`. */
function untilAgent(
  session: Session,
  threadId: string,
  description: string,
  done: (node: AgentNode) => boolean,
): Promise<AgentNode> {
  return waitFor(
    () => api(session).history(threadId),
    (view) =>
      treeOf(view.agents).some(
        (node) => node.description === description && done(node),
      ),
    `the agent "${description}"`,
  ).then((view) => agentNamed(view, description));
}

type ToolResult = Extract<HistoryEntry, { kind: 'tool_result' }>['content'];

function resultsOf(view: ConversationView, tool: string): ToolResult[] {
  return view.entries.flatMap((entry) =>
    entry.kind === 'tool_result' && entry.content.tool === tool
      ? [entry.content]
      : [],
  );
}

function lastResultOf(view: ConversationView, tool: string): ToolResult {
  const result = resultsOf(view, tool).at(-1);
  if (result === undefined)
    throw new Error(`No result of ${tool} in ${view.thread.id}`);
  return result;
}

/** What a send may leave behind: the history, the queue of the conversation and the runtime inbox of its tree. */
async function threadRows(
  session: Session,
  threadId: string,
): Promise<{ entries: number; pending: number; inbox: number }> {
  const view = await api(session).history(threadId);
  const { rows } = await harness.pool.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM app.runtime_inbox i
       JOIN app.runtime_tasks t ON t.task_id = i.recipient_id WHERE t.root_id = $1`,
    [view.chat.rootAgentId],
  );
  return {
    entries: view.entries.length,
    pending: view.pending.length,
    inbox: rows[0]?.count ?? 0,
  };
}

/**
 * Root sessions of the owner: sessions without a parent (a conversation's chat). A root is a run of the default
 * agent `chat`, so `ofChat` counts the roots whose version is of that agent.
 */
async function rootSessions(
  ownerId: string,
): Promise<{ total: number; ofChat: number }> {
  const { rows } = await harness.pool.query<{
    total: number;
    ofChat: number;
  }>(
    `SELECT count(*)::int AS total, count(r.id)::int AS "ofChat"
       FROM app.conversations s
       JOIN app.agent_versions v ON v.id = s.agent_version_id
       LEFT JOIN app.agents r ON r.id = v.agent_id AND r.builtin_key = 'chat'
      WHERE s.owner_id = $1 AND s.parent_id IS NULL`,
    [ownerId],
  );
  const [counts] = rows;
  if (counts === undefined) throw new Error('the root count returned no row');
  return counts;
}

// ---------------------------------------------------------------------------------------------------------------
// The library
// ---------------------------------------------------------------------------------------------------------------

describe('custom-agents / runtime - API integration (real AppModule + real Postgres + real library, scripted model)', () => {
  beforeAll(async () => {
    // One live app with workers; the rows make their own employees, roles and records.
    harness = await boot();
    recorder.model.completeText({ text: TITLE });
    admin = await seedSuperAdmin(
      harness.app,
      `e2e-runtime-admin-${randomUUID()}`,
    );
    made.users.push(admin.id);
    restoreModels = await useRunModels(liveApp, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });
    await addModel(liveApp, admin, { id: R_MODEL, ...HAIKU_TEST_PRICES });
    restoreBuiltins = await pointBuiltinsAt(liveApp, admin, DEFAULT_MODEL);
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (harness === undefined) return;
    try {
      try {
        await restoreBuiltins?.();
        await restoreModels?.();
      } finally {
        // Records and personal grants go with their employee, shares with the role.
        await removeRunRows(harness.pool, {
          models: [DEFAULT_MODEL, R_MODEL],
          roles: made.roles,
          users: made.users,
        });
      }
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  // ---------------------------------------------------------------------------------------------------------------
  // INT-3: the real library is what the chat lists and what a start asks - built-ins, a colleague's agent, the chip
  // ---------------------------------------------------------------------------------------------------------------
  // AC: AC-12.1 "Given an administrator changed the prompt of `general-purpose`, when an employee starts that agent in a new
  //   conversation, then the agent works with the new prompt without a platform release"; AC-12.3 "Given a new installation without
  //   administrator records, when an employee writes in the chat and starts the deep research, then the chat and the research work as
  //   before the feature"; AC-12.4 "Given an employee has no role but has personal rights, when he writes in the chat, then the chat
  //   answers him"; AC-12.5 "when he opens `deep-research` only to the role SRE, then employees outside that role do not see the deep
  //   research"; AC-14.1 (real roles); AC-14.4 "Given Anya's agent has a model Anya no longer has the right to, when Anya starts the
  //   agent from the chat, then the agent does not start and Anya sees which model is unavailable to her"; AC-15.1 "Given Anya shared
  //   the agent with the role SRE and turned on 'offer in the main chat', when Boris writes his next message in any conversation, then
  //   his chat knows that agent and can start it"; AC-15.2 "Given Anya turned the switch off, when Boris names the agent, then his chat
  //   neither offers nor starts it, while in Anya's chat the agent starts"; AC-15.6 "Given Boris put Anya's agent into the message field
  //   with the 'Use in chat' button, when he sends the message, then Anya's agent starts, although Boris has his own of the same name";
  //   AC-17.1 "then the conversation and the agent list show the author 'Anya' at the name". Design: UC-1, UC-2 (the
  //   second half), UC-3 (the listing half), UC-4, UC-8, UC-9, UC-10, UC-E1, UC-E2 (route half), DC-1, DC-2, DC-6, KD-4, KD-7.
  // Behavior: a message reaches the root, which reads the real `listVisible` of its owner on EVERY model step -> a start asks the real
  //   `resolve` for the runner -> the child's view carries the record's origin.
  // Rows (ordered; each row states its own Given):
  //   A. The agents of the built-in rows migration (AC-12.3, AC-12.4; data-model design-agents.md KD-4, DC-22). Given Vera with no role and only
  //      a personal model right; When she writes in a new conversation; Then the chat answers (the root starts from the default agent `chat` by
  //      its key, whatever its audience) and her chat lists `deep-research`: a built-in record, a row without an owner, is seen by every
  //      enabled employee, with a role or without (plugins design-plugins.md, KD-3). Given Boris and Gleb, each in some role; When each
  //      writes; Then both chats list `deep-research` too;
  //      Boris confirms an `agents.brief` card for it and the run's `team` equals the subagents of its active version - the migrated
  //      content is a valid, startable deep agent.
  //   B. A colleague's agent in the chat (AC-14.1, AC-14.4, AC-15.1, AC-15.2, AC-15.6, AC-17.1; UC-8, UC-9, UC-10, UC-E1, UC-E2).
  //      Given Anya leads a plugin with R, a copy of her agent, the administrator gives it to SRE and Boris turned it on; When Boris writes
  //      any message; Then his root's first model call lists R as `<plugin>:<name>` (author Anya); Boris turns the plugin off and writes again:
  //      R is gone from the list (plugins KD-5; the 'offer in the main chat' switch of a share is gone), while Anya's own root starts her
  //      personal agent. Boris turns the plugin on; he sends a message with a chip `recordId` of R: 200, the
  //      root's input carries R's number and the chip appears in the history (`record`: id, kind, name); the root starts R by its name; the child's
  //      `AgentView.origin` names R, version 1, author `{ Anya }`, `firstRun: true`, and the second start of R by Boris has `firstRun: false`.
  //      The chip with a number the chat of Boris cannot launch (a personal record of Gleb, a record of a plugin given to Payments, R with the plugin off, a
  //      number that does not exist) -> 404 `RECORD_NOT_FOUND`, the same body for each, and no `runtime_*` queue row or history entry was added
  //      for that send. (A name the runner does not see starting a temporary agent, data-model KD-5, DC-24: row "invisible" of
  //      `data-model-agents.int.e2e-spec.ts`.)
  //      Given R's model is disallowed for Anya by the administrator (`AccessAdminController`); When Anya starts R from her chat; Then the root's
  //      tool result carries `model_not_allowed` and the model's number and there is no child; `POST /api/agents/:id/restart` of her earlier
  //      finished run of R -> 409 `START_REFUSED` with `reason: 'model_not_allowed'` and `model` the same number; the agent list is unchanged.
  // Catches: a chat that refuses an
  //   employee with no role because it asks the audience of the chat record; a list read once per conversation (a colleague's new agent or
  //   a switched-off one appears or lingers until a new conversation); the list built from the AUTHOR's view or including `offerInChat` off;
  //   a chip checked against the whole library instead of what the chat may launch (a colleague's private record is launched through a
  //   crafted `recordId`), or a rejected chip that still enqueued the message; the author's label missing; a restart whose refusal is a 500 or whose
  //   `model` is lost; a migrated agent that violates its own content schema and fails only at the first real start.
  // @category: core-functionality
  // @dependency: LibraryService (listVisible, resolve, resolveBuiltin), ConversationsService (chip), ThreadsController, start_agent / start_deep_agent, AccessService, IdentityDirectory, runtime workers, Postgres
  // @complexity: high
  // Implementation: `api` e2e runs on a test database migrated by the initial set, so the agents of the built-in rows migration are there;
  //   their models are pointed at the run's model by `pointBuiltinsAt` and given back in `afterAll`. Row B gives Anya's agent R a model of its
  //   own, allowed through SRE only: a personal deny for Anya changes R and nothing of her chat.
  it(
    'INT-3 A: the chat starts from the default agent `chat` by key for an employee with no role, and `deep-research`, a built-in record every employee sees, starts through its brief',
    async () => {
      const chat = BUILTIN.chat;
      const deepResearch = BUILTIN.deepResearch;
      // Given: Boris in SRE, Gleb in another role, Vera in no role with a personal right on the chat's model
      const sre = await newRole('sre-int3a', [DEFAULT_MODEL]);
      const other = await newRole('other-int3a', [DEFAULT_MODEL]);
      const boris = await newEmployee('Boris', [sre]);
      const gleb = await newEmployee('Gleb', [other]);
      const vera = await newEmployee('Vera', []);
      await personalModel(vera, 'allow', DEFAULT_MODEL);
      const chatRecord = await panelRecord(chat.id);
      const research = await panelRecord(deepResearch.id);

      // When: Vera, with no role, writes
      const veraText = 'INT-3 A: Vera writes in the chat';
      scriptTask(veraText, [{ text: 'INT-3 A: the answer to Vera' }]);
      const veraThread = await firstMessage(vera, veraText);
      // Then: the chat answers - the root starts from `chat` by its key, whatever its audience - and lists `deep-research`
      await untilAnswered(vera, veraThread, 'INT-3 A: the answer to Vera');
      const veraCall = firstCallFor(veraText);
      expect(veraCall.agentName).toBe(chatRecord.name);
      expect(
        listingHeads(veraCall, START_DEEP_AGENT).filter((head) =>
          head.startsWith(`${deepResearch.name} (`),
        ),
      ).toHaveLength(1);

      // When: Gleb and Boris, each in a role, write; Then both chats list `deep-research`
      const threads: string[] = [];
      for (const [employee, text] of [
        [gleb, 'INT-3 A: Gleb writes in the chat'],
        [boris, 'INT-3 A: Boris writes in the chat'],
      ] as const) {
        scriptTask(text, [{ text: `${text}: answer` }]);
        const thread = await firstMessage(employee, text);
        threads.push(thread);
        await untilAnswered(employee, thread, `${text}: answer`);
        expect(
          listingHeads(firstCallFor(text), START_DEEP_AGENT).filter((head) =>
            head.startsWith(`${deepResearch.name} (`),
          ),
        ).toHaveLength(1);
      }

      // Boris confirms a brief: the migrated deep agent is a valid, startable agent, its run carries the team of its active version
      const borisThread = threads[1];
      if (borisThread === undefined)
        throw new Error('Boris has no conversation');
      const question = 'INT-3 A: how does the payments queue behave?';
      const briefText = 'INT-3 A: Boris asks for a deep research';
      scriptTask(briefText, [
        { calls: [startResearch(question)] },
        { text: 'INT-3 A: the brief is decided' },
      ]);
      scriptTask(briefTask(question), [
        { text: 'INT-3 A: the deep agent answered' },
      ]);
      await api(boris).send(borisThread, briefText);
      const awaiting = await waitFor(
        () => api(boris).history(borisThread),
        (view) =>
          view.decisions.some(
            (decision) =>
              decision.kind === AGENTS_BRIEF_CONFIRMATION &&
              decision.status === 'open',
          ),
        'the brief of the research deep agent',
      );
      const brief = awaiting.decisions.find(
        (decision) => decision.kind === AGENTS_BRIEF_CONFIRMATION,
      );
      if (brief === undefined) throw new Error('No brief to decide');
      await api(boris).decide(brief.decisionId, { approve: true });
      const deepAgent = await untilAgent(
        boris,
        borisThread,
        question,
        (node) => node.origin?.recordId === deepResearch.id,
      );
      const run = await api(boris).run(deepAgent.agentId);
      expect([
        run.origin.recordId,
        run.origin.kind,
        run.brief.question,
      ]).toEqual([deepResearch.id, 'deep_agent', question]);
      expect(run.team.map((member) => member.name)).toEqual(
        research.kind === 'deep_agent'
          ? research.content.subagents.map((subagent) => subagent.name)
          : [],
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "INT-3 B: the chat lists and starts a colleague's record by name for the runner's real roles, the plugin enablement and the model on every step, refuses a chip it may not launch, and a refused start or restart answers with the model",
    async () => {
      // Given: SRE allows R's model and is R's audience; every employee's chat model comes from Chat, so a change of
      // SRE touches R only. Gleb is in Payments.
      // Anya and Gleb lead plugins (plugins KD-7); the administrator gives the plugins to roles
      const chatRole = await newRole('chat-int3b', [DEFAULT_MODEL]);
      const sre = await newRole('sre-int3b', [R_MODEL]);
      const payments = await newRole('payments-int3b', []);
      const leads = await newRole('plugin-leads-int3b', []);
      await setRoleRights(liveApp, admin, leads.id, { managePlugins: true });
      const anya = await newEmployee('Anya', [chatRole, sre, leads]);
      const boris = await newEmployee('Boris', [chatRole, sre]);
      const gleb = await newEmployee('Gleb', [chatRole, payments, leads]);
      const name = recordName('Incident review');
      const own = await createRecord(
        liveApp,
        anya,
        agentBody(name, { model: R_MODEL }),
      );
      const sreTools = await shareThroughPlugin(liveApp, anya, [own.id], {
        sharer: admin,
        roleIds: [sre.id],
        enabledBy: [boris],
      });
      const [r] = sreTools.records;
      if (r === undefined) throw new Error('no plugin record R');
      // What Boris's chat calls R by: `<plugin>:<name>` (plugins KD-3)
      const rName = listedNameOf(r);
      const glebPersonal = await createRecord(
        liveApp,
        gleb,
        agentBody(recordName('Gleb personal agent'), { model: DEFAULT_MODEL }),
      );
      const glebOwn = await createRecord(
        liveApp,
        gleb,
        agentBody(recordName('Payments agent'), { model: DEFAULT_MODEL }),
      );
      const {
        records: [glebPayments],
      } = await shareThroughPlugin(liveApp, gleb, [glebOwn.id], {
        sharer: admin,
        roleIds: [payments.id],
        enabledBy: [gleb],
      });
      if (glebPayments === undefined)
        throw new Error('no plugin record of Payments');
      const listedR = (call: ModelCall): string[] =>
        listingHeads(call, START_AGENT).filter((head) =>
          head.startsWith(`${rName} (`),
        );

      // When: Boris writes any message; Then: his chat lists R with its author
      const listed = 'INT-3 B: Boris writes';
      scriptTask(listed, [{ text: 'INT-3 B: the answer to Boris' }]);
      const borisThread = await firstMessage(boris, listed);
      await untilAnswered(boris, borisThread, 'INT-3 B: the answer to Boris');
      expect(listedR(firstCallFor(listed))).toEqual([`${rName} (by Anya)`]);

      // Boris turns the plugin off; he writes again: R is gone from his list, which is read anew on every step
      await setPluginEnabled(liveApp, boris, sreTools.plugin.id, false);
      const switchedOff = 'INT-3 B: Boris writes without R in the list';
      scriptTask(switchedOff, [{ text: 'INT-3 B: R is not in the list' }]);
      await api(boris).send(borisThread, switchedOff);
      await untilAnswered(boris, borisThread, 'INT-3 B: R is not in the list');
      expect(listedR(firstCallFor(switchedOff))).toEqual([]);

      // ... while Anya's own chat starts her personal agent (the run she restarts at the end of the row)
      const anyaText = 'INT-3 B: Anya starts her agent';
      const anyaTask = 'INT-3 B: the task of R from Anya';
      scriptTask(anyaText, [
        {
          calls: [startAgent('INT-3 B: R of Anya', anyaTask, name)],
        },
        { text: 'INT-3 B: Anya started R' },
      ]);
      scriptTask(anyaTask, [{ text: 'INT-3 B: the report of R for Anya' }]);
      const anyaThread = await firstMessage(anya, anyaText);
      const anyaRun = await untilAgent(
        anya,
        anyaThread,
        'INT-3 B: R of Anya',
        (node) => node.status === 'completed',
      );
      await untilAnswered(anya, anyaThread, 'INT-3 B: Anya started R');

      // Boris turns the plugin on; he sends a message with the chip of R: the root reads R's number and starts R
      // by its name, and the child is labelled with R and its author
      await setPluginEnabled(liveApp, boris, sreTools.plugin.id, true);
      const chipped = 'INT-3 B: Boris chose the agent of Anya';
      const chipTask = 'INT-3 B: the task of R by chip';
      scriptTask(chipText(chipped, { kind: 'agent', id: r.id, name: rName }), [
        { calls: [startAgent('INT-3 B: R by chip', chipTask, rName)] },
        { text: 'INT-3 B: R started by chip' },
      ]);
      scriptTask(chipTask, [{ text: 'INT-3 B: the report of R by chip' }]);
      const sent = await api(boris).raw(
        'post',
        `/threads/${borisThread}/messages`,
        { text: chipped, recordId: r.id, sendKey: randomUUID() },
      );
      expect(sent.status).toBe(202);
      const chippedView = await untilAnswered(
        boris,
        borisThread,
        'INT-3 B: R started by chip',
      );
      expect(
        chippedView.entries.flatMap((entry) =>
          entry.kind === 'user_message' && entry.content.text === chipped
            ? [entry.content.record]
            : [],
        ),
      ).toEqual([{ id: r.id, kind: 'agent', name: rName }]);
      const chipRun = agentNamed(chippedView, 'INT-3 B: R by chip');
      expect([chipRun.origin, chipRun.firstRun]).toEqual([
        {
          recordId: r.id,
          kind: 'agent',
          version: 1,
          // The run's origin is the agent row's own name, not the listed `<plugin>:<name>` (store/sessions.ts originOf)
          name: r.name,
          author: { id: anya.id, name: 'Anya' },
          builtinKey: null,
          subagent: null,
        },
        true,
      ]);

      // A chip the chat of Boris may not launch: one 404 for each, and the send leaves nothing behind. The run's
      // report wakes the chat once more (an unscripted answer ends the thread); the rows are read after it.
      await untilIdle(
        boris,
        borisThread,
        (view) => {
          const last = view.entries.at(-1);
          return (
            last?.kind === 'model_answer' &&
            last.content.text === UNSCRIPTED_ANSWER
          );
        },
        'the chat answering the report of the chip run',
      );
      const rowsBefore = await threadRows(boris, borisThread);
      const chipAnswer = async (recordId: string): Promise<ApiError> =>
        expectError(
          api(boris).raw('post', `/threads/${borisThread}/messages`, {
            text: 'INT-3 B: a chip outside what the chat may launch',
            recordId,
            sendKey: randomUUID(),
          }),
          404,
        );
      const answers = [
        await chipAnswer(glebPersonal.id),
        await chipAnswer(glebPayments.id),
        await chipAnswer(randomUUID()),
        await chipAnswer('not-a-uuid'),
      ];
      await setPluginEnabled(liveApp, boris, sreTools.plugin.id, false);
      answers.push(await chipAnswer(r.id));
      await setPluginEnabled(liveApp, boris, sreTools.plugin.id, true);
      expect(answers.map((answer) => answer.errorCode)).toEqual(
        Array(answers.length).fill('RECORD_NOT_FOUND'),
      );
      for (const answer of answers) expect(answer).toEqual(answers[0]);
      expect(await threadRows(boris, borisThread)).toEqual(rowsBefore);

      // Boris starts R a second time: no longer his first run of it
      const again = 'INT-3 B: Boris starts R again';
      const againTask = 'INT-3 B: the second task of R';
      scriptTask(again, [
        { calls: [startAgent('INT-3 B: R the second time', againTask, rName)] },
        { text: 'INT-3 B: R started the second time' },
      ]);
      scriptTask(againTask, [{ text: 'INT-3 B: the second report of R' }]);
      await api(boris).send(borisThread, again);
      const againView = await untilAnswered(
        boris,
        borisThread,
        'INT-3 B: R started the second time',
      );
      const againRun = agentNamed(againView, 'INT-3 B: R the second time');
      expect([againRun.origin?.recordId, againRun.firstRun]).toEqual([
        r.id,
        false,
      ]);

      // A conversation's root keeps its link to the record it runs: the built-in `chat`
      expect(await rootSessions(boris.id)).toEqual({ total: 1, ofChat: 1 });

      // An employee with no right on the chat's model: the first message is refused with the model, and no root exists
      const dima = await newEmployee('Dima', []);
      const { id: dimaThread } = await api(dima).createThread();
      const firstRefused = await expectBody(
        api(dima).raw('post', `/threads/${dimaThread}/messages`, {
          text: 'INT-3 B: Dima writes without rights',
          sendKey: randomUUID(),
        }),
        409,
        StartRefusedErrorSchema,
      );
      expect([firstRefused.reason, firstRefused.model]).toEqual([
        'model_not_allowed',
        DEFAULT_MODEL,
      ]);
      expect(await rootSessions(dima.id)).toEqual({ total: 0, ofChat: 0 });

      // The administrator denies Anya R's model: her chat's start of R is refused with the model, and so is the
      // restart of her finished run of R; her agent list does not change
      await personalModel(anya, 'deny', R_MODEL);
      const denied = 'INT-3 B: Anya starts R without the right to the model';
      scriptTask(denied, [
        {
          calls: [
            startAgent(
              'INT-3 B: R without the model',
              'INT-3 B: the task without the model',
              name,
            ),
          ],
        },
        { text: 'INT-3 B: the model of R is denied' },
      ]);
      const agentListBefore = (await api(anya).agentList()).agents.map(
        (agent) => agent.agentId,
      );
      await api(anya).send(anyaThread, denied);
      const deniedView = await untilAnswered(
        anya,
        anyaThread,
        'INT-3 B: the model of R is denied',
      );
      const deniedStart = lastResultOf(deniedView, START_AGENT);
      expect([
        deniedStart.outcome,
        deniedStart.refusalReason,
        deniedStart.refusalDetail,
      ]).toEqual(['refused', 'model_not_allowed', { model: R_MODEL }]);
      expect(treeOf(deniedView.agents).map((node) => node.agentId)).toEqual([
        anyaRun.agentId,
      ]);
      const restartRefused = await expectBody(
        api(anya).raw('post', `/agents/${anyaRun.agentId}/restart`),
        409,
        StartRefusedErrorSchema,
      );
      expect([restartRefused.reason, restartRefused.model]).toEqual([
        'model_not_allowed',
        R_MODEL,
      ]);
      expect(
        (await api(anya).agentList()).agents.map((agent) => agent.agentId),
      ).toEqual(agentListBefore);
    },
    TEST_TIMEOUT_MS,
  );
});
