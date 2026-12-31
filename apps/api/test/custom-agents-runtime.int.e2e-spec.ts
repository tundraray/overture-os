import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  CATALOGUE_HEADINGS,
  conversationMessages,
  createScriptedModel,
  DEFAULT_USAGE,
  listUnder,
  typedText,
  type ScriptedModel,
  type ScriptedReply,
  type ScriptedToolCall,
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
import { waitFor } from '@overture-os/db/testing';

import {
  addModel,
  allowRole,
  grantTo,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
  type RunRole,
} from './support/access';
import { chatApi, expectBody, expectError, type ChatApi } from './support/api';
import {
  appOfBoot,
  createTestApp,
  type TestApp,
} from './support/createTestApp';
import {
  agentBody,
  BUILTIN,
  createRecord,
  listedNameOf,
  pointBuiltinsAt,
  recordName,
  setPluginEnabled,
  setRoleRights,
  shareThroughPlugin,
} from './support/library';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  type Session,
} from './support/session';

/** Bound of one test. */
const TEST_TIMEOUT_MS = 300_000;

/** The platform's default chat model while the file runs (`useRunModels`) and the model of the built-in records (`pointBuiltinsAt`): the chat runs on it. */
const DEFAULT_MODEL = runModel('haiku');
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

/** One agent call as the tests read it: the run's name, its instructions, its latest user message and its history. */
interface ModelCall {
  /** The definition name: the record name in the run's snapshot. */
  readonly agentName: string;
  readonly instructions: string;
  /** The task or the user's message the call answers (a chip line included). */
  readonly lastUser: string | undefined;
  /** The history with the platform messages: at a root they hold the chat's list. */
  readonly messages: TurnCall['messages'];
}

function modelCallOf(call: TurnCall): ModelCall {
  const lastUser = conversationMessages(call.messages).findLast(
    (message) => message.role === 'user',
  );

  return {
    agentName: call.agentName,
    instructions: call.instructions,
    lastUser:
      lastUser?.role === 'user' ? typedText(lastUser.content) : undefined,
    messages: call.messages,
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
 * calls go through a recorder of their instructions and messages. A call no script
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
 * The lines of a list a root's model is told of without the record descriptions: `<name> (<whose>)`
 * (chat-listing.ts), so a description dropped over the budget changes nothing here.
 */
function listingHeads(call: ModelCall, heading: string): string[] {
  return listUnder(call, heading).map((line) => line.split(' — ')[0] ?? '');
}

/** The user's message as the root's model reads it with the chip of an agent (step-common.ts `chosenLine`). */
function chipText(
  text: string,
  record: { kind: 'agent' | 'deep_agent'; id: string; name: string },
): string {
  return `${text}\n\n[The user chose a record: ${record.kind} ${record.id} "${record.name}": start it by its name]`;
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
/** What this file created; `afterAll` deletes exactly these rows (a user's records and grants go with him). */
const made = { users: [] as string[], roles: [] as string[] };

/** The app of the file, as the restore of `pointBuiltinsAt` and a `ChatApi` reach it. */
const liveApp = appOfBoot(() => harness);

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

/** A user of the run with the display `name`, put into `roles`, remembered for the cleanup. */
async function newUser(
  name: string,
  roles: readonly RunRole[],
): Promise<Session> {
  const session = await createUser(liveApp, admin, { name });
  made.users.push(session.id);
  for (const role of roles) await role.add(session);
  return session;
}

/** A personal right of the user on `model`, or a personal deny. */
async function personalModel(
  user: Session,
  effect: 'allow' | 'deny',
  model: string,
): Promise<void> {
  await grantTo(
    liveApp,
    admin,
    { userId: user.id },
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

/** A new conversation of the user with its first message sent. */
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
  if (result === undefined) {
    throw new Error(`No result of ${tool} in ${view.thread.id}`);
  }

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

describe('library agents at run time: API integration (real AppModule + real Postgres + real library, scripted model)', () => {
  beforeAll(async () => {
    // One live app with workers; the rows make their own users, roles and records.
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
        // Records and personal grants go with their user, shares with the role.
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

  it(
    'the chat starts from the default agent `chat` by key for a user with no role, and `deep-research`, a built-in record every user sees, starts through its brief',
    async () => {
      const chat = BUILTIN.chat;
      const deepResearch = BUILTIN.deepResearch;
      // Given: Boris in SRE, Gleb in another role, Vera in no role with a personal right on the chat's model
      const sre = await newRole('sre-int3a', [DEFAULT_MODEL]);
      const other = await newRole('other-int3a', [DEFAULT_MODEL]);
      const boris = await newUser('Boris', [sre]);
      const gleb = await newUser('Gleb', [other]);
      const vera = await newUser('Vera', []);
      await personalModel(vera, 'allow', DEFAULT_MODEL);
      const chatRecord = await panelRecord(chat.id);

      // When: Vera, with no role, writes
      const veraText = 'INT-3 A: Vera writes in the chat';
      scriptTask(veraText, [{ text: 'INT-3 A: the answer to Vera' }]);
      const veraThread = await firstMessage(vera, veraText);
      // Then: the chat answers - the root starts from `chat` by its key, whatever its audience - and lists `deep-research`
      await untilAnswered(vera, veraThread, 'INT-3 A: the answer to Vera');
      const veraCall = firstCallFor(veraText);
      expect(veraCall.agentName).toBe(chatRecord.name);

      expect(
        listingHeads(veraCall, CATALOGUE_HEADINGS.deepAgents).filter((head) =>
          head.startsWith(`${deepResearch.name} (`),
        ),
      ).toHaveLength(1);

      // When: Gleb and Boris, each in a role, write; Then both chats list `deep-research`
      const threads: string[] = [];

      for (const [user, text] of [
        [gleb, 'INT-3 A: Gleb writes in the chat'],
        [boris, 'INT-3 A: Boris writes in the chat'],
      ] as const) {
        scriptTask(text, [{ text: `${text}: answer` }]);
        const thread = await firstMessage(user, text);
        threads.push(thread);
        await untilAnswered(user, thread, `${text}: answer`);

        expect(
          listingHeads(
            firstCallFor(text),
            CATALOGUE_HEADINGS.deepAgents,
          ).filter((head) => head.startsWith(`${deepResearch.name} (`)),
        ).toHaveLength(1);
      }

      // Boris confirms a brief: the migrated deep agent is a valid, startable agent
      const borisThread = threads[1];
      if (borisThread === undefined) {
        throw new Error('Boris has no conversation');
      }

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
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "the chat lists and starts a colleague's record by name for the runner's real roles, the plugin enablement and the model on every step, refuses a chip it may not launch, and a refused start or restart answers with the model",
    async () => {
      // Given: SRE allows R's model and is R's audience; every user's chat model comes from Chat, so a change of
      // SRE touches R only. Gleb is in Payments.
      // Anya and Gleb lead plugins; the administrator gives the plugins to roles
      const chatRole = await newRole('chat-int3b', [DEFAULT_MODEL]);
      const sre = await newRole('sre-int3b', [R_MODEL]);
      const payments = await newRole('payments-int3b', []);
      const leads = await newRole('plugin-leads-int3b', []);
      await setRoleRights(liveApp, admin, leads.id, { managePlugins: true });
      const anya = await newUser('Anya', [chatRole, sre, leads]);
      const boris = await newUser('Boris', [chatRole, sre]);
      const gleb = await newUser('Gleb', [chatRole, payments, leads]);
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

      // What Boris's chat calls R by: `<plugin>:<name>`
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

      if (glebPayments === undefined) {
        throw new Error('no plugin record of Payments');
      }

      const listedR = (call: ModelCall): string[] =>
        listingHeads(call, CATALOGUE_HEADINGS.agents).filter((head) =>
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
        {
          text: chipped,
          tools: [{ kind: 'agent', id: r.id }],
          sendKey: randomUUID(),
        },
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
            ? entry.content.tools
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
            tools: [{ kind: 'agent', id: recordId }],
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

      // A user with no right on the chat's model: the first message is refused with the model, and no root exists
      const dima = await newUser('Dima', []);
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
      // restart of her finished run of R; her conversation's agents do not change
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
        treeOf(await api(anya).threadAgents(anyaThread)).map(
          (node) => node.agentId,
        ),
      ).toEqual([anyaRun.agentId]);
    },
    TEST_TIMEOUT_MS,
  );
});
