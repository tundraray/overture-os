// create-and-test / test-run and trainer-dialog - API integration (real AppModule + real Postgres + MCP fixture process, workers on,
//   scripted model)
// Design Docs: docs/features/create-and-test/design-test-run.md (TR-1 – TR-5: the write barrier, rights, one fix, the main path, the
//   cap) and design-trainer-dialog.md, Test Strategy UC-1, UC-3, UC-6, UC-7 (UC-2 is folded into TR-1).
//
// Harness: one `createTestApp({ workers: true, mcpServers: ['backoffice'] })`, booted again over the same database and the same
//   scripted model for the restart (the last case). Every run starts from a chat (`start_trainer`, the chat scripted by its name) and goes through a plan:
//   `library_overview` → `propose_plan` and its confirmed card → `create_agent`. The trainer is scripted by its description. Each test run is scripted by its test task, answering by the prompt of its version; the
//   judge — the built-in agent `Judge`, a child of the trainer, scripted by its name — answers `passed` in JSON on a run's answer that
//   carries `PASS`, `failed` on any other, and fails on a provider error when it carries `JUDGE_ERROR`. A judged round hands the turn
//   to the trainer's model, which sums it up. The fixture's call log is the proof that a changing call never left.
//
// Not repeated here: the hand-over rules (unit `test-run-step.spec.ts`), the judge's mapping of its answer and its end (unit `judge.spec.ts`),
//   `canTrain` rows (unit `training-rules.spec.ts`), the training's own write barrier and cap (self-learning-training), the fork's copy
//   and its refusals (create-and-test-fork).

import { randomUUID } from 'node:crypto';
import {
  createLatch,
  modelError,
  type RecordedModelCall,
  type ScriptedAnswer,
  type ScriptedReply,
  type ScriptedToolCall,
  userText,
} from '@overture-os/agents/testing';
import {
  AgentTasksViewSchema,
  BUILTIN_NAMES,
  CHAT_BUILTIN_KEY,
  JUDGE_BUILTIN_KEY,
  QualityDimensionSchema,
  SelfLearningSettingsSchema,
  START_TRAINER_TOOL,
  TestRunRunningErrorSchema,
  TestRunViewSchema,
  TRAINER_OFFER_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
  TrainingActivatedSchema,
  TrainingStateSchema,
  type ConversationView,
  pinnedRecordIds,
  type DeepAgentContent,
  type HistoryEntry,
  type TestRunView,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';
import { readFixtureLog } from '@overture-os/mcp-fixture';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  allowRole,
  grantTo,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  type RunRole,
  spendOf,
  useRunModels,
} from './support/access';
import { chatApi, expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  createRecord,
  deepAgentBody,
  getRecord,
  listLibrary,
  pointBuiltinsAt,
  putRecord,
  listedNameOf,
  recordName,
  setRoleRights,
  shareThroughPlugin,
} from './support/library';
import { BACKOFFICE_SERVER, LOGS_SERVER } from './support/mcp-servers';
import { briefTask } from './support/record-tools';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  type Session,
} from './support/session';

const TEST_TIMEOUT_MS = 300_000;
const MODEL = runModel('haiku-test-run');
const TITLE = 'Test run';

const CREATE_NOTE = `mcp__${BACKOFFICE_SERVER}__create_incident_note`;
const GET_ORDER = `mcp__${BACKOFFICE_SERVER}__get_order`;
const NOTE_ARGS = { orderId: 'ord-0000a001', text: 'from a test run' };

/** Markers of a run's answer the judge reads; no description or test text carries them. */
const PASS = 'ANSWER-PASS';
const FAIL = 'ANSWER-FAIL';
const JUDGE_ERROR = 'ANSWER-JUDGE-ERROR';

const AGENT_DESCRIPTION = 'Sorts orders out by the user description.';

/** 120 000 output tokens: 0,06 USD at the test prices. */
const COSTLY = { inputTokens: 10, outputTokens: 120_000 };
/** 220 000 output tokens: 0,11 USD, past a cap of 0,1 USD. */
const PAST_CAP = { inputTokens: 10, outputTokens: 220_000 };

/** The prompts of a created agent: its version 1 and the trainer's fix. */
interface Prompts {
  readonly base: string;
  readonly proposed: string;
}

function promptsOf(tag: string): Prompts {
  const unique = `${tag} ${randomUUID().slice(0, 8)}`;
  return { base: `BASE ${unique}`, proposed: `PROPOSED ${unique}` };
}

function call(
  tool: string,
  args: Record<string, unknown> = {},
): ScriptedToolCall {
  return { tool, args };
}

function planCall(
  name: string,
  tasks: readonly string[],
  servers: readonly string[] = [BACKOFFICE_SERVER],
): ScriptedToolCall {
  return call('propose_plan', {
    name,
    description: AGENT_DESCRIPTION,
    servers,
    tests: tasks.map((task) => ({ task, expected: `The answer to "${task}"` })),
  });
}

/** `create_agent` of a deep agent with one subagent, both on `servers`. */
function createAgentCall(
  name: string,
  prompts: Prompts,
  servers: readonly string[] = [BACKOFFICE_SERVER],
): ScriptedToolCall {
  return call('create_agent', {
    name,
    description: AGENT_DESCRIPTION,
    prompt: prompts.base,
    servers,
    subagents: [
      {
        name: 'reader',
        description: 'Reads an order',
        prompt: 'Read the order and retell it.',
        servers,
      },
    ],
  });
}

/** The hypothesis of a proposed version whose change is `change`. */
function hypothesisOf(change: string) {
  return {
    observation: 'The past runs read the same data twice.',
    change,
    expectedEffect: 'Fewer tool calls at the same quality.',
    risk: 'A shorter prompt may skip a step.',
  };
}

function proposeCall(prompts: Prompts): ScriptedToolCall {
  return call('propose_version', {
    prompt: prompts.proposed,
    scripts: [],
    hypothesis: hypothesisOf('A more precise prompt.'),
  });
}

/** The dialog up to the plan: the library and the plan of `tasks`; its answer on the card goes next. */
function dialog(name: string, tasks: readonly string[]): ScriptedAnswer[] {
  return [
    { calls: [call('library_overview')] },
    { calls: [planCall(name, tasks)] },
  ];
}

/**
 * The runs of one test: on a version with the proposed prompt `proposed`, on version 1 `calls` first (when given) and then
 * `base`. The report document is the double's.
 */
function scriptTest(
  task: string,
  prompts: Prompts,
  answers: {
    readonly base: ScriptedAnswer | ReturnType<typeof modelError>;
    readonly proposed?: ScriptedAnswer;
    readonly calls?: ScriptedAnswer['calls'];
  },
  first: readonly ScriptedReply[] = [],
) {
  const reply: ScriptedReply = (messages, recorded) => {
    if (recorded.instructions.includes(prompts.proposed))
      return answers.proposed ?? { text: PASS };
    return answers.calls !== undefined && messages.at(-1)?.role === 'user'
      ? { calls: answers.calls }
      : answers.base;
  };
  return harness.model.script({ task: briefTask(task) }, first, {
    thereafter: reply,
  });
}

/** The user texts of a judge's call: its task carries the description, the test and the run's answer. */
function judgeText(recorded: RecordedModelCall): string {
  return recorded.messages
    .flatMap((message) =>
      message.role === 'user' ? [userText(message.content)] : [],
    )
    .join('\n');
}

/**
 * The judge's final answer: the JSON object of its answer fields on one answer — every dimension scored, a passing
 * answer at 4 with no critical error, a failing one at 1 with one — or a provider error.
 */
const judgeAnswer: ScriptedReply = (_messages, recorded) => {
  const text = judgeText(recorded);
  if (text.includes(JUDGE_ERROR)) return modelError();
  const passed = text.includes(PASS);
  return {
    text: JSON.stringify({
      ...Object.fromEntries(
        QualityDimensionSchema.options.map((dimension) => [
          dimension,
          passed ? '4' : '1',
        ]),
      ),
      critical: passed ? 'none' : 'The answer misses the result.',
      assessable: 'yes',
      reason: passed
        ? 'The answer gives the result.'
        : 'The answer misses the result.',
    }),
  };
};

function toolResults(
  entries: readonly HistoryEntry[],
  tool: string,
): Extract<HistoryEntry, { kind: 'tool_result' }>['content'][] {
  return entries.flatMap((entry) =>
    entry.kind === 'tool_result' && entry.content.tool === tool
      ? [entry.content]
      : [],
  );
}

let harness: TestApp;
let admin: Session;
/** Users who may train their own agents and use the back office. */
let ownTrainers: RunRole;
/** Holders of the right to train any agent in the panel. */
let anyTrainers: RunRole;
/** Users with no training right. */
let plain: RunRole;
let judge: { readonly calls: readonly RecordedModelCall[] };
let restoreModels: (() => Promise<void>) | undefined;
let restoreBuiltins: (() => Promise<void>) | undefined;
const made = { users: [] as string[], roles: [] as string[] };

async function user(role: RunRole): Promise<Session> {
  const session = await createUser(harness.app, admin);
  made.users.push(session.id);
  await role.add(session);
  return session;
}

async function runRole(
  name: string,
  rights: { trainOwn?: boolean; trainAny?: boolean },
): Promise<RunRole> {
  const role = await allowRole(harness.app, admin, {
    name,
    models: [MODEL],
    servers: [BACKOFFICE_SERVER],
  });
  made.roles.push(role.id);
  if (Object.keys(rights).length > 0) await setRights(role, rights);
  return role;
}

function setRights(
  role: RunRole,
  rights: { trainOwn?: boolean; trainAny?: boolean },
) {
  return apiRequest(
    harness.app,
    admin,
    'patch',
    `/admin/roles/${role.id}`,
    rights,
  ).expect(200);
}

/** The conversation each started test run is in. */
const threads = new Map<string, string>();

function threadOf(testRunId: string): string {
  const threadId = threads.get(testRunId);
  if (threadId === undefined) throw new Error(`No thread of ${testRunId}`);
  return threadId;
}

/** The description each chat gives its trainer, by the text of the user's message that asked for it. */
const trainerAsks = new Map<string, string>();

/**
 * The chat, scripted by its name: its message carries the platform's trainer line after the user's text, so no task script
 * matches it. While `start_trainer` is offered it starts the trainer on the description of the message it answers;
 * afterwards it acknowledges the trainer's report.
 */
const chatReply: ScriptedReply = (_messages, recorded) => {
  if (!recorded.toolNames.includes(START_TRAINER_TOOL))
    return { text: 'Understood.' };
  const text = recorded.messages
    .flatMap((message) =>
      message.role === 'user' ? [userText(message.content)] : [],
    )
    .join('\n');
  const asked = [...trainerAsks.keys()].findLast((one) => text.includes(one));
  if (asked === undefined)
    throw new Error('The chat answers no message that asked for the trainer');
  return {
    calls: [call(START_TRAINER_TOOL, { description: trainerAsks.get(asked) })],
  };
};

/** A message that asks for the test-run trainer. */
function askForTrainer(session: Session, threadId: string, text: string) {
  return chatApi(harness.app, session).raw(
    'post',
    `/threads/${threadId}/messages`,
    { text, tools: [{ kind: 'trainer' }], sendKey: randomUUID() },
  );
}

/** Asks for the trainer in a new chat, which starts it on `description`; the run's id once its trainer exists. */
async function started(session: Session, description: string): Promise<string> {
  const api = chatApi(harness.app, session);
  const asked = `Build me an agent ${randomUUID()}`;
  trainerAsks.set(asked, description);
  const { id } = await api.createThread();
  expect((await askForTrainer(session, id, asked)).status).toBe(202);
  const [trainer] = await waitFor(
    () => api.threadAgents(id),
    (agents) => agents.length > 0,
    'the trainer under the chat',
  );
  if (trainer === undefined) throw new Error('no trainer');
  threads.set(trainer.agentId, id);
  return trainer.agentId;
}

/** Waits for an open card of the run in its conversation, other than `answered`. */
async function openCard(
  session: Session,
  testRunId: string,
  kind: string,
  answered?: string,
) {
  const find = (view: ConversationView) =>
    view.decisions.find(
      (one) =>
        one.agentId === testRunId &&
        one.kind === kind &&
        one.status === 'open' &&
        one.decisionId !== answered,
    );
  const view = await waitFor(
    () => chatApi(harness.app, session).history(threadOf(testRunId)),
    (one) => find(one) !== undefined,
    `an open ${kind} card of ${testRunId}`,
    90_000,
  );
  return find(view)!;
}

/** Starts a test run with the cap of the settings set to `capUsd` for the start only. */
async function startedUnderCap(
  session: Session,
  description: string,
  capUsd: number,
): Promise<string> {
  const settingsPath = '/admin/self-learning/settings';
  const settings = await expectBody(
    apiRequest(harness.app, admin, 'get', settingsPath),
    200,
    SelfLearningSettingsSchema,
  );
  const putCap = (trainingCapUsd: number) =>
    expectBody(
      apiRequest(harness.app, admin, 'put', settingsPath, {
        memoryIndexTokens: settings.memoryIndexTokens,
        trainingCapUsd,
        nightlyReview: settings.nightlyReview,
        trainingAttempts: settings.trainingAttempts,
        trainingPastTasks: settings.trainingPastTasks,
        qualityThreshold: settings.qualityThreshold,
        qualityDrop: settings.qualityDrop,
      }),
      200,
      SelfLearningSettingsSchema,
    );
  await putCap(capUsd);
  try {
    return await started(session, description);
  } finally {
    await putCap(settings.trainingCapUsd);
  }
}

function testRunView(
  session: Session,
  testRunId: string,
): Promise<TestRunView> {
  return expectBody(
    apiRequest(harness.app, session, 'get', `/test-runs/${testRunId}`),
    200,
    TestRunViewSchema,
  );
}

function untilTestRun(
  session: Session,
  testRunId: string,
  until: (view: TestRunView) => boolean,
  what: string,
): Promise<TestRunView> {
  return waitFor(
    () => testRunView(session, testRunId),
    until,
    `test run ${testRunId}: ${what}`,
    90_000,
  );
}

function untilStatus(
  session: Session,
  testRunId: string,
  status: TestRunView['status'],
) {
  return untilTestRun(
    session,
    testRunId,
    (view) => view.status === status,
    status,
  );
}

/** The user confirms the trainer's plan on its card. */
async function confirmPlan(
  session: Session,
  testRunId: string,
  answered?: string,
) {
  const card = await openCard(
    session,
    testRunId,
    TRAINER_PLAN_CONFIRMATION,
    answered,
  );
  await chatApi(harness.app, session).decide(card.decisionId, {
    approve: true,
  });
}

function activate(session: Session, testRunId: string, version: number) {
  return apiRequest(
    harness.app,
    session,
    'post',
    `/test-runs/${testRunId}/activate`,
    { version },
  );
}

function startTraining(session: Session, agentId: string) {
  return apiRequest(
    harness.app,
    session,
    'post',
    `/library/${agentId}/training`,
    {},
  );
}

/** The calls that reached the back office, by tool. */
function sentTools(): string[] {
  return readFixtureLog(harness.fixtureLog.callLog).map((entry) => entry.tool);
}

/** The judge's calls about the test `task`. */
function judgeCallsOf(task: string): RecordedModelCall[] {
  return judge.calls.filter((recorded) => judgeText(recorded).includes(task));
}

/** A private deep agent of a new user of `role`. */
async function foreignAgent(role: RunRole, tag: string) {
  return createRecord(
    harness.app,
    await user(role),
    deepAgentBody(recordName(tag), MODEL),
  );
}

/** The app of the current boot, as the restores of `useRunModels` and `pointBuiltinsAt` reach it after the restart. */
const liveApp = new Proxy({} as TestApp['app'], {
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
    mcpServers: ['backoffice'],
    ...(harness === undefined ? {} : { model: harness.model }),
  });
}

describe('create-and-test / test-run - the trainer agrees a plan, creates and tests a new agent, sends nothing outside, stays under its cap', () => {
  beforeAll(async () => {
    harness = await boot();
    harness.model.completeText({ text: TITLE });
    admin = await seedSuperAdmin(
      harness.app,
      `e2e-test-run-admin-${randomUUID().slice(0, 8)}`,
    );
    made.users.push(admin.id);
    restoreModels = await useRunModels(liveApp, admin, {
      chat: { id: MODEL, ...HAIKU_TEST_PRICES },
    });
    restoreBuiltins = await pointBuiltinsAt(liveApp, admin, MODEL);
    ownTrainers = await runRole('test-run-own', { trainOwn: true });
    anyTrainers = await runRole('test-run-any', { trainAny: true });
    plain = await runRole('test-run-none', {});
    judge = harness.model.script(
      { agent: BUILTIN_NAMES[JUDGE_BUILTIN_KEY] },
      [],
      { thereafter: judgeAnswer },
    );
    harness.model.script({ agent: BUILTIN_NAMES[CHAT_BUILTIN_KEY] }, [], {
      thereafter: chatReply,
    });
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (harness === undefined) return;
    try {
      try {
        await restoreBuiltins?.();
        await restoreModels?.();
      } finally {
        await removeRunRows(harness.pool, {
          models: [MODEL],
          roles: made.roles,
          users: made.users,
        });
      }
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  // test-run UC-1 (AC-04.1, NFR-01) with trainer-dialog UC-2 (AC-01.3, AC-04.1, NFR-01, DC-1), the run where every test passes and
  //   'Train' on an agent whose only conversations are its test runs (TRAINING_NO_PAST_TASKS).
  // Catches: a changing call of a test run sent to the server or asked of the starter; a message taken by the trainer or by a
  //   test's run; a fix round after a clean first round; test runs taken for the agent's past tasks.
  it(
    'TR-1: a test run calls a changing and a reading tool -> only the read reaches the server, nobody is asked; messages during the round -> 404; all pass -> one round, no version',
    async () => {
      const anya = await user(ownTrainers);
      const api = chatApi(harness.app, anya);
      const prompts = promptsOf('barrier');
      const description = `The agent sorts orders out ${prompts.base}.`;
      const task = `Sort the order out ${prompts.base}`;
      const name = recordName('Order review');
      harness.model.script({ task: description }, [
        ...dialog(name, [task]),
        { calls: [createAgentCall(name, prompts)] },
        { text: 'The order review passed its one test on version 1.' },
      ]);
      const held = createLatch();
      scriptTest(task, prompts, { base: { text: PASS } }, [
        {
          latch: held,
          calls: [
            call(CREATE_NOTE, NOTE_ARGS),
            call(GET_ORDER, { orderId: NOTE_ARGS.orderId }),
          ],
        },
      ]);
      const sentBefore = sentTools();

      const testRunId = await started(anya, description);
      await confirmPlan(anya, testRunId);
      await held.reached();
      const working = await untilTestRun(
        anya,
        testRunId,
        (view) => view.tests[0]?.rounds[0]?.conversationId != null,
        'the run of round 1',
      );
      const runId = working.tests[0]?.rounds[0]?.conversationId ?? '';

      // Messages while the round goes: the trainer and the test's run answer as missing agents
      expect(working).toMatchObject({ phase: 'working' });
      for (const agentId of [testRunId, runId])
        expect(
          (
            await expectError(
              api.raw('post', `/agents/${agentId}/messages`, {
                text: 'more',
                sendKey: randomUUID(),
              }),
              404,
            )
          ).errorCode,
        ).toBe('AGENT_NOT_FOUND');
      held.open();
      const done = await untilStatus(anya, testRunId, 'done');

      // The write barrier
      expect(sentTools().slice(sentBefore.length)).toEqual(['get_order']);
      const runPage = await api.agentPage(runId);
      expect(toolResults(runPage.entries, 'create_incident_note')).toEqual([
        expect.objectContaining({ outcome: 'recorded', args: NOTE_ARGS }),
      ]);
      expect(toolResults(runPage.entries, 'get_order')[0]?.outcome).toBe(
        'success',
      );
      expect(
        (await api.history(threadOf(testRunId))).decisions.map(
          (one) => one.kind,
        ),
      ).toEqual([TRAINER_PLAN_CONFIRMATION]);
      // The summary is the trainer's, not its test's
      expect(runPage.training).toMatchObject({ run: null });

      // One round, no fix
      expect(done).toMatchObject({
        phase: 'result',
        rounds: [{ version: 1, passed: 1, total: 1, canActivate: false }],
        fixSkipped: 'not_needed',
        canDelete: true,
      });
      expect(done.tests[0]?.rounds).toHaveLength(1);
      expect(done.pool.map((one) => one.status)).toEqual(
        Array(4).fill('completed'),
      );

      // Test runs are not the agent's past tasks
      const agentId = done.agent?.id ?? '';
      const record = await getRecord(harness.app, anya, agentId);
      if (record.kind !== 'deep_agent') throw new Error('not a deep agent');
      await putRecord(harness.app, anya, agentId, {
        kind: 'deep_agent',
        name: record.name,
        description: record.description,
        version: record.version,
        content: {
          ...record.content,
          selfLearning: true,
          skills: pinnedRecordIds(record.content.skills),
        },
      });
      expect(
        (await expectError(startTraining(anya, agentId), 409)).errorCode,
      ).toBe('TRAINING_NO_PAST_TASKS');
    },
    TEST_TIMEOUT_MS,
  );

  // test-run UC-3 (AC-01.1, AC-08.3, AC-08.4, DC-7); trainer-dialog 'Run routes' (activation TRAINING_BASE_CHANGED).
  // Catches: a start without the right; the trainer not shown the starter's servers; an agent visible to another user; a result
  //   or an activation for anybody but the starter; an activation over a version the author saved since; an activation after the right
  //   is taken; the training routes and card showing a test run.
  it(
    "TR-2: no trainOwn -> 403 and nothing spent; the trainer lists the starter's servers; another user gets 404; a saved version -> TRAINING_BASE_CHANGED; without the right activation is 403; training routes do not see the run",
    async () => {
      const ownRights = await runRole('test-run-rights', { trainOwn: true });
      const anya = await user(ownRights);
      const boris = await user(anyTrainers);
      const gleb = await user(plain);
      const prompts = promptsOf('rights');
      const description = `The agent reconciles orders ${prompts.base}.`;
      const task = `Reconcile the order ${prompts.base}`;
      const name = recordName('Order reconciliation');

      // Without the right: 403, no conversation, no spend
      expect(
        (
          await expectError(
            askForTrainer(
              gleb,
              (await chatApi(harness.app, gleb).createThread()).id,
              description,
            ),
            403,
          )
        ).errorCode,
      ).toBe('TRAINING_FORBIDDEN');
      expect(await spendOf(harness.pool, gleb.id, MODEL)).toEqual([]);

      harness.model.script({ task: description }, [
        ...dialog(name, [task]),
        { calls: [createAgentCall(name, prompts)] },
        { calls: [proposeCall(prompts)] },
        { text: 'Version 2 reconciles the order that version 1 got wrong.' },
      ]);
      scriptTest(task, prompts, { base: { text: FAIL } });
      const testRunId = await started(anya, description);
      await confirmPlan(anya, testRunId);
      const done = await untilStatus(anya, testRunId, 'done');
      const agentId = done.agent?.id ?? '';
      expect(done.rounds.map((round) => round.version)).toEqual([1, 2]);

      const { entries } = await chatApi(harness.app, anya).agentPage(testRunId);
      expect(toolResults(entries, 'library_overview')[0]?.text).toContain(
        BACKOFFICE_SERVER,
      );

      // Another user — even one who may train any agent — neither sees the agent nor reaches the run
      expect(
        (await listLibrary(harness.app, boris)).map((one) => one.id),
      ).not.toContain(agentId);
      for (const response of [
        apiRequest(harness.app, boris, 'get', `/test-runs/${testRunId}`),
        activate(boris, testRunId, 2),
      ])
        expect((await expectError(response, 404)).errorCode).toBe(
          'TRAINING_NOT_FOUND',
        );

      // The training routes and the agent's card do not show the test run
      expect(
        (
          await expectError(
            apiRequest(
              harness.app,
              anya,
              'get',
              `/library/${agentId}/training/${testRunId}`,
            ),
            404,
          )
        ).errorCode,
      ).toBe('TRAINING_NOT_FOUND');
      const state = await expectBody(
        apiRequest(harness.app, anya, 'get', `/library/${agentId}/training`),
        200,
        TrainingStateSchema,
      );
      expect([state.running, state.lastFinished]).toEqual([null, null]);

      // The author saves a version of her own: the run's version no longer replaces a version of the run
      const record = await getRecord(harness.app, anya, agentId);
      if (record.kind !== 'deep_agent') throw new Error('not a deep agent');
      const saved = await putRecord(harness.app, anya, agentId, {
        kind: 'deep_agent',
        name: record.name,
        description: record.description,
        version: record.version,
        content: {
          ...record.content,
          prompt: `${prompts.base} saved`,
          skills: pinnedRecordIds(record.content.skills),
        },
      });
      expect(
        (await expectError(activate(anya, testRunId, 2), 409)).errorCode,
      ).toBe('TRAINING_BASE_CHANGED');

      // The right taken: the activation is 403 and the saved version stays active
      await setRights(ownRights, { trainOwn: false });
      expect(
        (await expectError(activate(anya, testRunId, 2), 403)).errorCode,
      ).toBe('TRAINING_FORBIDDEN');
      expect((await getRecord(harness.app, anya, agentId)).version).toBe(
        saved.version,
      );
    },
    TEST_TIMEOUT_MS,
  );

  // test-run UC-4 (AC-06.1 – AC-06.3, DC-5).
  // Catches: a version proposed before the first round is judged; the fix task closed early ending the run without a fix; a third
  //   round or a second version when the second round fails too.
  it(
    'TR-3: an early propose_version is refused; failures in both rounds -> one version, exactly two rounds, then one model step that sums them up',
    async () => {
      const anya = await user(ownTrainers);
      const prompts = promptsOf('one-fix');
      const description = `The agent checks refunds ${prompts.base}.`;
      const task = `Check the refund ${prompts.base}`;
      const name = recordName('Refunds');
      const trainer = harness.model.script({ task: description }, [
        ...dialog(name, [task]),
        {
          calls: [
            createAgentCall(name, prompts),
            proposeCall(prompts),
            call('task_update', { taskId: 3, status: 'completed' }),
          ],
        },
        { calls: [proposeCall(prompts)] },
        { text: 'Version 2 fails the refund check as version 1 did.' },
      ]);
      scriptTest(task, prompts, {
        base: { text: FAIL },
        proposed: { text: FAIL },
      });

      const testRunId = await started(anya, description);
      await confirmPlan(anya, testRunId);
      const done = await untilStatus(anya, testRunId, 'done');

      const { entries } = await chatApi(harness.app, anya).agentPage(testRunId);
      expect(
        toolResults(entries, 'propose_version').map((result) => result.outcome),
      ).toEqual(['refused', 'success']);
      expect(done).toMatchObject({
        rounds: [
          { version: 1, passed: 0, total: 1, canActivate: false },
          { version: 2, passed: 0, total: 1, canActivate: true },
        ],
        fixSkipped: null,
      });
      expect(done.tests[0]?.rounds.map((round) => round.verdict)).toEqual([
        'failed',
        'failed',
      ]);
      expect(done.pool.map((one) => one.status)).toEqual(
        Array(4).fill('completed'),
      );
      expect(trainer.calls).toHaveLength(5);
    },
    TEST_TIMEOUT_MS,
  );

  // test-run UC-5 (AC-01.2, AC-03.1, AC-03.2, AC-04.2, AC-05.1, AC-05.2, AC-07.2 – AC-07.4, AC-08.1, AC-08.2, DC-1, DC-3, DC-4, DC-6);
  //   trainer-dialog 'Run routes' (activation by version) and the owner's rule on deleting the run's conversation.
  // Catches: a training started beside a running test run; a failed run sent to the judge; a judge error
  //   that decides a verdict; a wrong «N of M»; an activation while a round goes, of the active version or of one not of the run; an
  //   activation that does not switch to the fix or changes more than the prompts; a deleted agent that loses the spend or keeps its
  //   run links; a stop that loses or keeps the agent wrongly; a deleted conversation that marks the agent.
  it(
    'TR-4: start -> plan -> agent, a failed run and a judge error -> a fix passes -> activation by version -> deletion; stops before and after the agent',
    async () => {
      const anya = await user(ownTrainers);
      const api = chatApi(harness.app, anya);
      const prompts = promptsOf('main');
      const passing = `Why do payments fail ${prompts.base}?`;
      const unjudged = `How many errors per day ${prompts.base}?`;
      // Not an example of the description, so the judge's calls about it are told apart.
      const crashing = `Find the order ${prompts.base}`;
      const description = `The agent sorts payment errors out. Examples: "${passing}", "${unjudged}"`;
      const name = recordName('Payment errors');
      harness.model.script({ task: description }, [
        ...dialog(name, [passing, crashing, unjudged]),
        { calls: [createAgentCall(name, prompts)] },
        { calls: [call('test_results')] },
        { calls: [proposeCall(prompts)] },
        { text: 'Version 2 passes all three tests; version 1 passed one.' },
      ]);
      const held = createLatch();
      const heldFix = createLatch();
      scriptTest(
        passing,
        prompts,
        { base: { text: PASS }, proposed: { latch: heldFix, text: PASS } },
        [{ latch: held, text: PASS }],
      );
      scriptTest(crashing, prompts, { base: modelError() });
      scriptTest(unjudged, prompts, { base: { text: JUDGE_ERROR } });

      const testRunId = await started(anya, description);
      await confirmPlan(anya, testRunId);

      // While round 1 goes: the agent exists, task 1 closed and task 2 in progress, 'Train' names the running test run
      await held.reached();
      const running = await untilTestRun(
        anya,
        testRunId,
        (view) => view.agent !== null,
        'the agent',
      );
      const agentId = running.agent?.id ?? '';
      expect(running.pool.map((one) => one.status).slice(0, 2)).toEqual([
        'completed',
        'in_progress',
      ]);
      const blocked = await expectBody(
        startTraining(anya, agentId),
        409,
        TestRunRunningErrorSchema,
      );
      expect(blocked.threadId).toBe(threadOf(testRunId));
      held.open();

      // While the fix round goes the fix cannot be switched on
      await heldFix.reached();
      expect(
        (await expectError(activate(anya, testRunId, 2), 409)).errorCode,
      ).toBe('TRAINING_NOT_ACTIVATABLE');
      heldFix.open();
      const done = await untilStatus(anya, testRunId, 'done');

      // Round 1: one passed, the crashed run failed without the judge, the judge's error left its test unchecked; round 2 all pass
      expect(done.tests.map((test) => test.rounds[0]?.verdict)).toEqual([
        'passed',
        'failed',
        'unchecked',
      ]);
      expect(done.tests[1]?.rounds[0]?.reason).toMatch(/^The run ended failed/);
      expect(done.tests[2]?.rounds[0]?.reason).toMatch(
        /^The judge ended failed: /,
      );
      expect(judgeCallsOf(crashing)).toHaveLength(1);
      expect(
        done.rounds.map(({ version, passed, total, hypothesis }) => [
          version,
          passed,
          total,
          hypothesis?.change ?? null,
        ]),
      ).toEqual([
        [1, 1, 3, null],
        [2, 3, 3, 'A more precise prompt.'],
      ]);
      expect(done.rounds[1]?.canActivate).toBe(true);
      expect(done.fixSkipped).toBeNull();

      // The conversation's task list and a test run's run view read like any agent's
      await expectBody(
        api.raw('get', `/agents/${testRunId}/tasks`),
        200,
        AgentTasksViewSchema,
      );
      await api.run(done.tests[0]?.rounds[0]?.conversationId ?? '');

      // Activation by version: the fix's prompt, everything else of version 1; not again, not a version of no round
      const activated = await expectBody(
        activate(anya, testRunId, 2),
        200,
        TrainingActivatedSchema,
      );
      expect(activated.version).toBe(2);
      const record = await getRecord(harness.app, anya, agentId);
      if (record.kind !== 'deep_agent') throw new Error('not a deep agent');
      const kept = ({ prompt: _prompt, ...rest }: DeepAgentContent) => rest;
      expect([record.version, record.content.prompt]).toEqual([
        2,
        prompts.proposed,
      ]);
      expect(kept(record.content)).toEqual(kept(running.agent!.content));
      // The 'Agent' block shows the agent as it is: the activated fix's instructions
      expect((await testRunView(anya, testRunId)).agent?.content.prompt).toBe(
        prompts.proposed,
      );
      for (const version of [2, 9])
        expect(
          (await expectError(activate(anya, testRunId, version), 409))
            .errorCode,
        ).toBe('TRAINING_NOT_ACTIVATABLE');

      // Deletion: the record is gone, the result stays with its spend and without run links
      await apiRequest(
        harness.app,
        anya,
        'delete',
        `/library/${agentId}`,
      ).expect(204);
      await expectError(
        apiRequest(harness.app, anya, 'get', `/library/${agentId}`),
        404,
      );
      const deleted = await testRunView(anya, testRunId);
      expect(deleted).toMatchObject({
        agent: { id: agentId, deleted: true },
        spentUsd: done.spentUsd,
        activeVersion: null,
        canDelete: false,
      });
      expect(deleted.rounds.map((round) => round.canActivate)).toEqual([
        false,
        false,
      ]);
      expect(
        deleted.tests.map((test) => test.rounds[0]?.conversationId),
      ).toEqual([null, null, null]);

      // A stop before the agent leaves none
      const early = promptsOf('stop-early');
      const earlyDescription = `The agent counts the stock ${early.base}.`;
      const earlyHeld = createLatch();
      const earlyTrainer = harness.model.script({ task: earlyDescription }, [
        { latch: earlyHeld, text: 'Thinking.' },
      ]);
      const earlyId = await started(anya, earlyDescription);
      await earlyTrainer.called(1);
      // Right after the start task 1 is in progress
      expect((await testRunView(anya, earlyId)).pool[0]?.status).toBe(
        'in_progress',
      );
      await api.stopAgent(earlyId);
      expect((await untilStatus(anya, earlyId, 'stopped')).agent).toBeNull();

      // A stop after the agent keeps it, deletable; deleting the conversation leaves the agent, unmarked
      const late = promptsOf('stop-late');
      const lateDescription = `The agent reconciles warehouses ${late.base}.`;
      const lateTask = `Reconcile the warehouse ${late.base}`;
      const lateName = recordName('Warehouses');
      harness.model.script({ task: lateDescription }, [
        ...dialog(lateName, [lateTask]),
        { calls: [createAgentCall(lateName, late)] },
      ]);
      const lateHeld = createLatch();
      scriptTest(lateTask, late, { base: { text: PASS } }, [
        { latch: lateHeld, text: PASS },
      ]);
      const lateId = await started(anya, lateDescription);
      await confirmPlan(anya, lateId);
      await lateHeld.reached();
      const withAgent = await testRunView(anya, lateId);
      await api.stopAgent(lateId);
      expect(await untilStatus(anya, lateId, 'stopped')).toMatchObject({
        agent: { id: withAgent.agent?.id, deleted: false },
        canDelete: true,
      });
      await api.deleteThread(threadOf(lateId));
      await expectError(
        apiRequest(harness.app, anya, 'get', `/test-runs/${lateId}`),
        404,
      );
      expect(
        (await getRecord(harness.app, anya, withAgent.agent?.id ?? '')).name,
      ).toBe(lateName);
      expect(
        (await listLibrary(harness.app, anya)).map((one) => one.id),
      ).toContain(withAgent.agent?.id);
      lateHeld.open();
    },
    TEST_TIMEOUT_MS,
  );

  // test-run UC-2 (AC-07.1), the cap half; its restart is UC-6.
  // Catches: a model call after the cap; a verdict written after it or a version switched on by it.
  it(
    'TR-5: the cap ends the run in the fix round -> no call after it, round 1 judged, the fix not run, version 1 active',
    async () => {
      const anya = await user(ownTrainers);
      const prompts = promptsOf('cap');
      const description = `The agent looks for duplicates ${prompts.base}.`;
      const task = `Find the duplicates ${prompts.base}`;
      const name = recordName('Duplicates');
      harness.model.script({ task: description }, [
        ...dialog(name, [task]),
        { calls: [createAgentCall(name, prompts)] },
        { calls: [proposeCall(prompts)], usage: PAST_CAP },
      ]);
      const runs = scriptTest(task, prompts, { base: { text: FAIL } });
      const sentBefore = sentTools();
      const testRunId = await startedUnderCap(anya, description, 0.1);
      await confirmPlan(anya, testRunId);
      const capped = await untilStatus(anya, testRunId, 'stopped');

      expect(capped).toMatchObject({ phase: 'ended' });
      expect(capped.cappedAt).not.toBeNull();
      expect(capped.spentUsd).toBeGreaterThanOrEqual(0.1);
      expect(capped.tests[0]?.rounds[0]?.verdict).toBe('failed');
      expect(capped.tests[0]?.rounds[1]?.verdict ?? 'unchecked').toBe(
        'unchecked',
      );
      expect(
        runs.calls.filter((recorded) =>
          recorded.instructions.includes(prompts.proposed),
        ),
      ).toEqual([]);
      expect(sentTools().slice(sentBefore.length)).toEqual([]);
      expect(
        (await getRecord(harness.app, anya, capped.agent?.id ?? '')).version,
      ).toBe(1);
      // The cap stops the trainer, not the chat that started it
      expect(
        (await chatApi(harness.app, anya).history(threadOf(testRunId))).chat
          .status,
      ).not.toBe('failed');
    },
    TEST_TIMEOUT_MS,
  );

  // trainer-dialog UC-1 (AC-13.5 – AC-13.7, DC-2) with one unfinished run per user (KD-8) and the run's summary (KD-9).
  // Catches: an agent created or a test run started before the user confirmed the plan; the comment of a refused plan not
  //   reaching the trainer; tests not of the confirmed plan run; a second run beside an unfinished one; the chat stopped or
  //   charged by the run; a finished run woken by a message or a restart.
  it(
    'UC-1: a plan refused with a comment -> a corrected one; only the confirmed one creates the agent and runs its tests; a second run -> 409 TEST_RUN_RUNNING; a finished run takes nothing',
    async () => {
      const anya = await user(ownTrainers);
      const api = chatApi(harness.app, anya);
      const prompts = promptsOf('plan');
      const description = `The agent counts deliveries ${prompts.base}.`;
      const name = recordName('Deliveries');
      const refusedTask = `Count the deliveries ${prompts.base}`;
      const task = `Reconcile the delivery ${prompts.base}`;
      const comment = 'Reconcile them instead of counting';
      const trainer = harness.model.script({ task: description }, [
        { calls: [call('library_overview')] },
        { calls: [createAgentCall(name, prompts)] },
        { calls: [planCall(name, [refusedTask])] },
        { calls: [planCall(name, [task])] },
        { calls: [createAgentCall(name, prompts)] },
        { text: 'The delivery test passed on version 1.' },
      ]);
      const unused = scriptTest(refusedTask, prompts, { base: { text: PASS } });
      scriptTest(task, prompts, { base: { text: PASS } });

      const testRunId = await started(anya, description);
      const threadId = threadOf(testRunId);
      const card = await openCard(anya, testRunId, TRAINER_PLAN_CONFIRMATION);
      expect(card).toMatchObject({
        agentId: testRunId,
        content: { name, tests: [{ task: refusedTask }] },
      });
      expect(await testRunView(anya, testRunId)).toMatchObject({
        phase: 'dialog',
        plan: null,
        agent: null,
        tests: [],
      });

      // One unfinished run: the second names its conversation
      expect(
        await expectBody(
          askForTrainer(anya, (await api.createThread()).id, 'One more agent'),
          409,
          TestRunRunningErrorSchema,
        ),
      ).toMatchObject({ threadId });

      await api.decide(card.decisionId, { approve: false, comment });
      await confirmPlan(anya, testRunId, card.decisionId);
      const done = await untilStatus(anya, testRunId, 'done');

      expect(done.plan).toMatchObject({ name });
      expect(done.tests.map((test) => test.task)).toEqual([task]);
      expect(unused.calls).toEqual([]);
      const page = await api.agentPage(testRunId);
      expect(
        toolResults(page.entries, 'create_agent').map((one) => one.outcome),
      ).toEqual(['refused', 'success']);
      expect(toolResults(page.entries, 'propose_plan')[0]).toMatchObject({
        outcome: 'rejected',
        text: comment,
      });
      expect(JSON.stringify(trainer.calls[3]?.messages)).toContain(comment);
      expect(page.training).toMatchObject({
        closedReason: 'test_run',
        run: {
          phase: 'result',
          agent: { id: done.agent?.id, deleted: false },
          rounds: [{ passed: 1, total: 1 }],
        },
      });
      expect((await api.history(threadId)).training).toMatchObject({
        isRoot: false,
        testRun: true,
        closedReason: null,
        run: { phase: 'result' },
      });

      // A finished run is neither woken nor restarted
      for (const response of [
        api.raw('post', `/agents/${testRunId}/messages`, {
          text: 'One more',
          sendKey: randomUUID(),
        }),
        api.raw('post', `/agents/${testRunId}/restart`),
      ])
        expect((await expectError(response, 404)).errorCode).toBe(
          'AGENT_NOT_FOUND',
        );
    },
    TEST_TIMEOUT_MS,
  );

  // trainer-dialog UC-3 (AC-13.1, AC-13.3).
  // Catches: a take that writes a record into the library; another user's private agent in the trainer's list; a report that does
  //   not name the taken agent to the chat.
  it(
    'UC-3: an agent open to the starter is offered and taken on its card -> no record, the run ends and its report names the agent to the chat',
    async () => {
      const anya = await user(ownTrainers);
      const api = chatApi(harness.app, anya);
      // Boris leads a plugin and gives it, with a copy of his deep agent, to Anya, who turns it on (plugins KD-6)
      const leads = await runRole('test-run-plugin-lead', {});
      await setRoleRights(harness.app, admin, leads.id, {
        managePlugins: true,
      });
      const boris = await user(leads);
      const personal = await createRecord(
        harness.app,
        boris,
        deepAgentBody(recordName('Order summary'), MODEL),
      );
      const {
        records: [shared],
      } = await shareThroughPlugin(harness.app, boris, [personal.id], {
        userIds: [anya.id],
        enabledBy: [anya],
      });
      if (shared === undefined) throw new Error('no plugin record');
      const hidden = await foreignAgent(plain, 'Foreign agent');
      const libraryBefore = (await listLibrary(harness.app, anya))
        .map((one) => one.id)
        .sort();
      const description = `An agent for summaries is needed ${randomUUID()}`;
      harness.model.script({ task: description }, [
        { calls: [call('library_overview')] },
        {
          calls: [
            call('offer_agent', {
              agentId: shared.id,
              why: 'Already makes order summaries.',
            }),
          ],
        },
      ]);

      const testRunId = await started(anya, description);
      const card = await openCard(anya, testRunId, TRAINER_OFFER_CONFIRMATION);
      expect(card.content).toMatchObject({
        agent: { id: shared.id, kind: 'deep_agent' },
      });
      await api.decide(card.decisionId, { approve: true });
      expect(await untilStatus(anya, testRunId, 'done')).toMatchObject({
        phase: 'taken',
        taken: { id: shared.id },
      });

      const { entries } = await api.agentPage(testRunId);
      const listing = toolResults(entries, 'library_overview')[0]?.text;
      expect(listing).toContain(listedNameOf(shared));
      expect(listing).not.toContain(hidden.name);
      await waitFor(
        () => api.history(threadOf(testRunId)),
        (view) => JSON.stringify(view.entries).includes(shared.id),
        'the report with the taken agent in the chat',
      );
      expect(
        (await listLibrary(harness.app, anya)).map((one) => one.id).sort(),
      ).toEqual(libraryBefore);
    },
    TEST_TIMEOUT_MS,
  );

  // trainer-dialog UC-7 (AC-13.4, DC-3).
  // Catches: a server the starter may not use in a plan; an agent the starter may not start offered; a created agent shared or with
  //   a server outside the plan.
  it(
    "UC-7: the trainer plans a foreign server and offers another's private agent -> both refused; the agent is the starter's private record on the plan's servers",
    async () => {
      const anya = await user(ownTrainers);
      const hidden = await foreignAgent(plain, 'Closed agent');
      const prompts = promptsOf('data');
      const description = `The agent reads orders ${prompts.base}.`;
      const task = `Read the order ${prompts.base}`;
      const name = recordName('Order reading');
      harness.model.script({ task: description }, [
        { calls: [call('library_overview')] },
        {
          calls: [
            call('offer_agent', { agentId: hidden.id, why: 'It fits.' }),
            planCall(name, [task], [BACKOFFICE_SERVER, LOGS_SERVER]),
          ],
        },
        { calls: [planCall(name, [task])] },
        { calls: [createAgentCall(name, prompts)] },
        { text: 'The order test passed on version 1.' },
      ]);
      scriptTest(task, prompts, { base: { text: PASS } });

      const testRunId = await started(anya, description);
      await confirmPlan(anya, testRunId);
      const done = await untilStatus(anya, testRunId, 'done');

      const { entries } = await chatApi(harness.app, anya).agentPage(testRunId);
      expect(toolResults(entries, 'offer_agent')[0]?.outcome).toBe('refused');
      expect(
        toolResults(entries, 'propose_plan').map((result) => [
          result.outcome,
          result.refusalReason ?? null,
        ]),
      ).toEqual([
        ['refused', 'server_not_allowed'],
        ['success', null],
      ]);
      expect(done).toMatchObject({ taken: null, plan: { name } });
      const record = await getRecord(harness.app, anya, done.agent?.id ?? '');
      if (record.kind !== 'deep_agent') throw new Error('not a deep agent');
      expect(record).toMatchObject({ mine: true, audience: { roles: [] } });
      expect([
        record.content.servers,
        record.content.subagents.map((member) => member.servers),
      ]).toEqual([[BACKOFFICE_SERVER], [[BACKOFFICE_SERVER]]]);
    },
    TEST_TIMEOUT_MS,
  );

  // trainer-dialog UC-6 (NFR-02) with test-run UC-2 (the restart under the cap). Last in the file: it boots the app again.
  // Catches: an open card lost by a restart; a second agent after a restart; a restart that resets the spend and lets the run go
  //   past its cap.
  it(
    'UC-6: a restart with runs in the dialog and mid-round -> the open plan is confirmed and runs, the round keeps one agent and the spend and stops at the cap',
    async () => {
      // The dialog: the plan's card is open at the restart
      const boris = await user(ownTrainers);
      const dialogPrompts = promptsOf('restart-dialog');
      const dialogDescription = `The agent looks for invoices ${dialogPrompts.base}.`;
      const dialogTask = `Find the invoice ${dialogPrompts.base}`;
      const dialogName = recordName('Invoices after restart');
      harness.model.script({ task: dialogDescription }, [
        ...dialog(dialogName, [dialogTask]),
        { calls: [createAgentCall(dialogName, dialogPrompts)] },
        { text: 'The invoice test passed on version 1.' },
      ]);
      scriptTest(dialogTask, dialogPrompts, { base: { text: PASS } });
      const dialogId = await started(boris, dialogDescription);
      await openCard(boris, dialogId, TRAINER_PLAN_CONFIRMATION);

      // Mid-round under the cap: the agent's creation and the run's answer cost 0,06 USD each
      const gleb = await user(ownTrainers);
      const working = promptsOf('restart-working');
      const workingDescription = `The agent counts the revenue ${working.base}.`;
      const workingTask = `Count the revenue ${working.base}`;
      const workingName = recordName('Revenue');
      harness.model.script({ task: workingDescription }, [
        ...dialog(workingName, [workingTask]),
        {
          calls: [createAgentCall(workingName, working, [])],
          usage: COSTLY,
        },
      ]);
      const workingHeld = createLatch();
      const workingRuns = scriptTest(
        workingTask,
        working,
        { base: { text: PASS, usage: COSTLY } },
        [{ latch: workingHeld, text: PASS }],
      );
      const workingId = await startedUnderCap(gleb, workingDescription, 0.1);
      await confirmPlan(gleb, workingId);
      await workingRuns.called(1);
      const before = await testRunView(gleb, workingId);
      expect(before.cappedAt).toBeNull();

      await harness.close();
      harness = await boot();
      // The boot registers the run's servers anew, and a server's removal takes its grants with it
      await grantTo(
        harness.app,
        admin,
        { roleId: ownTrainers.id },
        {
          effect: 'allow',
          target: { kind: 'server', server: BACKOFFICE_SERVER },
        },
      );

      await confirmPlan(boris, dialogId);
      expect((await untilStatus(boris, dialogId, 'done')).phase).toBe('result');

      const stopped = await untilStatus(gleb, workingId, 'stopped');
      expect(stopped.cappedAt).not.toBeNull();
      expect(stopped.spentUsd).toBeGreaterThanOrEqual(before.spentUsd + 0.06);
      expect(stopped.agent?.id).toBe(before.agent?.id);
      expect(
        (await listLibrary(harness.app, gleb)).filter(
          (one) => one.name === workingName,
        ),
      ).toHaveLength(1);
    },
    TEST_TIMEOUT_MS,
  );
});
