// self-learning / training - API integration (real AppModule + real Postgres + MCP fixture process, workers on, scripted model)
// Design Doc: docs/features/self-learning/design-training.md, Test Strategy UC-1 (the write barrier), UC-2 (the cap), UC-3 (rights and
//   isolation), UC-4 (one trainer per agent), UC-5 (the main path); design-scripts.md DC-2 (activation guarded by the base version).
//
// Harness: one `createTestApp({ workers: true, mcpServers: ['backoffice'] })`; the fixture's call log is the proof that a changing call
//   never left. Every past task is a real run of the deep agent from its author's chat (`startDeepAgentInChat`). The deep agent of a case
//   answers by a reply function that tells the past run, the base replay and the proposed replay apart by their version's prompt; the
//   judge — the built-in agent `Judge`, a child of the trainer — answers its JSON by the order of the two reports in its task. The
//   trainer's script is keyed by its first task. TR-4 and TR-5 train
//   a plugin's agent (plugins KD-7): its lead copies it into his plugin, gives it to the recipients, and runs the copy for the past task.
//
// Not repeated here: the rows of `canTrain` (unit `training-rules.spec.ts`); the judge's mapping of its answer and the random order to a
//   verdict (unit `judge.spec.ts` in packages/agents); the memory rule outside a training tree is self-learning-memory; the report notice is deep-agents-agent-types INT (packages/agents).

import { randomUUID } from 'node:crypto';
import {
  createLatch,
  modelError,
  type RecordedModelCall,
  type ScriptedAnswer,
  type ScriptedReply,
  userText,
} from '@overture-os/agents/testing';
import type { AgentTurnMessage } from '@overture-os/agents';
import {
  AgentMemoryViewSchema,
  BUILTIN_NAMES,
  JUDGE_BUILTIN_KEY,
  RecordDetailSchema,
  TrainingActivatedSchema,
  TrainingStartedSchema,
  TrainingStateSchema,
  TrainingViewSchema,
  SelfLearningSettingsSchema,
  type AgentMemoryView,
  type CreateRecordBody,
  type DeepAgentContent,
  type HistoryEntry,
  type RecordDetail,
  type Script,
  type TrainingView,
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
  useRunModels,
} from './support/access';
import { chatApi, expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  auditOfRecord,
  createRecord,
  deepAgentBody,
  getRecord,
  listedNameOf,
  pointBuiltinsAt,
  putRecord,
  recordName,
  shareThroughPlugin,
} from './support/library';
import { BACKOFFICE_SERVER } from './support/mcp-servers';
import {
  briefTask,
  startDeepAgentInChat,
  treeOf,
  untilAgentStatus,
} from './support/record-tools';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  type Session,
} from './support/session';

const TEST_TIMEOUT_MS = 300_000;
const MODEL = runModel('haiku-training');
/** The name of the judge's runs: its built-in record's. */
const JUDGE_NAME = BUILTIN_NAMES[JUDGE_BUILTIN_KEY];

const CREATE_NOTE = `mcp__${BACKOFFICE_SERVER}__create_incident_note`;
const GET_ORDER = `mcp__${BACKOFFICE_SERVER}__get_order`;
const NOTE_ARGS = { orderId: 'ord-0000a001', text: 'from a replay' };
/** Code that calls the changing tool and returns how the call ended: `recorded` in a training tree. */
const NOTE_CODE = [
  `try { await callTool(${JSON.stringify(CREATE_NOTE)}, ${JSON.stringify(NOTE_ARGS)}); return "sent"; }`,
  'catch (error) { return error.outcome; }',
].join('\n');
const NOTE_SCRIPT: Script = {
  name: 'note',
  description: 'Writes the incident note of the order',
  input: '',
  code: NOTE_CODE,
  class: 'write',
  owner: null,
};

const PAST_REPORT = 'Report of the past run.';
const BASE_REPORT = 'Report of the base.';
const PROPOSED_REPORT = 'Report of the proposed version.';
const CHANGES = 'A shorter prompt, the same script.';
const ROUND_2_CHANGES = 'An even shorter prompt.';
/** A description and a text of the user's memory the past run writes: the trainer never sees them. */
const SECRET_DESCRIPTION = 'Preference of Anya zx81';
const SECRET_TEXT = 'Anya likes reports as tables qq42';

/** The trainer's first task, as the start writes it. */
function trainerTask(name: string, version: number): string {
  return `Train the agent "${name}": the base is its version ${version}. Follow your task list.`;
}

function taskUpdate(taskId: number, status: string) {
  return { tool: 'task_update', args: { taskId, status } };
}

/** The prompt markers of one deep agent: its past version, the base the training starts from and the proposal. */
interface Prompts {
  readonly past: string;
  readonly base: string;
  readonly proposed: string;
}

function promptsOf(tag: string): Prompts {
  return {
    past: `PAST ${tag}`,
    base: `BASE ${tag}`,
    proposed: `PROPOSED ${tag}`,
  };
}

/**
 * The deep agent's answers, told apart by the prompt of the run's version: the past run answers its report (after `pastCalls`), the
 * base replay makes `baseCalls` first, the proposed replay answers at once. The report document is the double's.
 */
function deepAgentReply(
  prompts: Prompts,
  calls: {
    readonly past?: ScriptedAnswer['calls'];
    readonly base?: ScriptedAnswer['calls'];
  } = {},
): ScriptedReply {
  return (messages: readonly AgentTurnMessage[], call: RecordedModelCall) => {
    const first = messages.at(-1)?.role === 'user';
    if (call.instructions.includes(prompts.proposed))
      return { text: PROPOSED_REPORT };
    const own = call.instructions.includes(prompts.past)
      ? { calls: calls.past, report: PAST_REPORT }
      : { calls: calls.base, report: BASE_REPORT };
    return first && own.calls !== undefined
      ? { calls: own.calls }
      : { text: own.report };
  };
}

/** The judge's final answer: `proposed_better` whatever order the two reports come in its task. */
const judgeReply: ScriptedReply = (messages) => {
  const text = messages
    .flatMap((message) =>
      message.role === 'user' ? [userText(message.content)] : [],
    )
    .join('\n');
  const proposedFirst =
    text.indexOf(PROPOSED_REPORT) < text.indexOf(BASE_REPORT);
  return {
    text: JSON.stringify({
      verdict: proposedFirst ? 'first' : 'second',
      reason: 'The proposed report is clearer.',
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
/** Authors who may train their own agents and use the back office. */
let ownTrainers: RunRole;
/** Holders of the right to train any agent in the panel. */
let anyTrainers: RunRole;
/** Users with no training right. */
let plain: RunRole;
/** Holders of the right to lead plugins (plugins KD-7), with no training right of their own. */
let pluginLeads: RunRole;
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
  rights: { trainOwn?: boolean; trainAny?: boolean; managePlugins?: boolean },
): Promise<RunRole> {
  const role = await allowRole(harness.app, admin, {
    name,
    models: [MODEL],
    servers: [BACKOFFICE_SERVER],
  });
  made.roles.push(role.id);
  if (Object.keys(rights).length > 0)
    await apiRequest(
      harness.app,
      admin,
      'patch',
      `/admin/roles/${role.id}`,
      rights,
    ).expect(200);
  return role;
}

/** A self-learning deep agent of `author` on its past prompt, with the back office at the deep agent itself. */
function trainedAgentBody(
  name: string,
  prompts: Prompts,
): Extract<CreateRecordBody, { kind: 'deep_agent' }> {
  const body = deepAgentBody(name, MODEL);
  return {
    ...body,
    content: {
      ...body.content,
      prompt: prompts.past,
      servers: [BACKOFFICE_SERVER],
      selfLearning: true,
    },
  };
}

/** Saves a new version of the agent with `content` over its current one. */
function saveVersion(
  author: Session,
  record: RecordDetail,
  content: Partial<DeepAgentContent>,
): Promise<RecordDetail> {
  if (record.kind !== 'deep_agent') throw new Error('not a deep agent');
  return putRecord(harness.app, author, record.id, {
    kind: 'deep_agent',
    name: record.name,
    description: record.description,
    version: record.version,
    content: { ...record.content, ...content },
  });
}

/**
 * A deep agent of `author` with one completed past task run on its past prompt, then saved as the base version (version 2, its
 * prompt `prompts.base`, `scripts`). Returns the record at version 2 and the past task's conversation. With `plugin` the agent is
 * a plugin's record (plugins KD-1): `author`, who must lead plugins, copies his agent into a plugin of his, releases it, gives it to
 * `plugin.recipients`, and he and they turn it on; the past task is the author's run of the plugin's copy, which is returned.
 */
async function agentWithPastTask(
  author: Session,
  tag: string,
  options: {
    readonly scripts?: readonly Script[];
    readonly pastCalls?: ScriptedAnswer['calls'];
    readonly baseCalls?: ScriptedAnswer['calls'];
    readonly plugin?: { readonly recipients: readonly Session[] };
  } = {},
): Promise<{
  readonly record: RecordDetail;
  readonly prompts: Prompts;
  readonly pastId: string;
  readonly threadId: string;
}> {
  const prompts = promptsOf(`${tag} ${randomUUID().slice(0, 8)}`);
  const personal = await createRecord(
    harness.app,
    author,
    trainedAgentBody(recordName(`Trainee ${tag}`), prompts),
  );
  const created =
    options.plugin === undefined
      ? personal
      : await pluginCopy(author, personal, options.plugin.recipients);
  const question = `Question ${prompts.past}`;
  harness.model.script({ task: briefTask(question) }, [], {
    thereafter: deepAgentReply(prompts, {
      ...(options.pastCalls === undefined ? {} : { past: options.pastCalls }),
      ...(options.baseCalls === undefined ? {} : { base: options.baseCalls }),
    }),
  });
  const api = chatApi(harness.app, author);
  const { threadId, deepAgentId } = await startDeepAgentInChat(
    harness.model,
    api,
    {
      record: { id: created.id, name: listedNameOf(created) },
      question,
      chatTask: `Start ${prompts.past}`,
    },
  );
  await untilAgentStatus(api, threadId, deepAgentId, 'completed');
  const record = await saveVersion(author, created, {
    prompt: prompts.base,
    scripts: [...(options.scripts ?? [])],
  });
  return { record, prompts, pastId: deepAgentId, threadId };
}

/** `record` copied into a released plugin of `lead`, given to `recipients`; the lead and they turn it on. */
async function pluginCopy(
  lead: Session,
  record: RecordDetail,
  recipients: readonly Session[],
): Promise<RecordDetail> {
  const { records } = await shareThroughPlugin(harness.app, lead, [record.id], {
    userIds: recipients.map((recipient) => recipient.id),
    enabledBy: [lead, ...recipients],
  });
  const [copy] = records;
  if (copy === undefined) throw new Error('no copy in the plugin');
  return copy;
}

function startTraining(session: Session, recordId: string) {
  return apiRequest(
    harness.app,
    session,
    'post',
    `/library/${recordId}/training`,
  );
}

async function started(session: Session, recordId: string): Promise<string> {
  const { trainingId } = await expectBody(
    startTraining(session, recordId),
    201,
    TrainingStartedSchema,
  );
  return trainingId;
}

function trainingView(
  session: Session,
  recordId: string,
  trainingId: string,
): Promise<TrainingView> {
  return expectBody(
    apiRequest(
      harness.app,
      session,
      'get',
      `/library/${recordId}/training/${trainingId}`,
    ),
    200,
    TrainingViewSchema,
  );
}

function untilTraining(
  session: Session,
  recordId: string,
  trainingId: string,
  status: TrainingView['status'],
): Promise<TrainingView> {
  return waitFor(
    () => trainingView(session, recordId, trainingId),
    (view) => view.status === status,
    `training ${trainingId} to be ${status}`,
    60_000,
  );
}

/** The settings' cap of a training's spend window. */
async function settingsCapUsd(): Promise<number> {
  return (
    await expectBody(
      apiRequest(harness.app, admin, 'get', '/admin/self-learning/settings'),
      200,
      SelfLearningSettingsSchema,
    )
  ).trainingCapUsd;
}

/** The agent's memory as its author sees it. */
function agentMemory(
  session: Session,
  recordId: string,
): Promise<AgentMemoryView> {
  return expectBody(
    apiRequest(harness.app, session, 'get', `/library/${recordId}/memory`),
    200,
    AgentMemoryViewSchema,
  );
}

/** The calls that reached the back office, by tool. */
function sentTools(): string[] {
  return readFixtureLog(harness.fixtureLog.callLog).map((entry) => entry.tool);
}

/** The judge answers every training's pair: the built-in agent `Judge`, a child of the trainer, by its name. */
function scriptJudge(): void {
  harness.model.script({ agent: JUDGE_NAME }, [], { thereafter: judgeReply });
}

describe('self-learning / training - the trainer changes nothing outside, stays under its cap and its rights, and its version is switched on by its starter only', () => {
  beforeAll(async () => {
    harness = await createTestApp({
      workers: true,
      mcpServers: ['backoffice'],
    });
    harness.model.completeText({ text: 'Training' });
    admin = await seedSuperAdmin(
      harness.app,
      `e2e-training-admin-${randomUUID().slice(0, 8)}`,
    );
    made.users.push(admin.id);
    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: MODEL, ...HAIKU_TEST_PRICES },
    });
    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, MODEL);
    ownTrainers = await runRole('train-own', { trainOwn: true });
    anyTrainers = await runRole('train-any', { trainAny: true });
    plain = await runRole('train-none', {});
    pluginLeads = await runRole('plugin-leads', { managePlugins: true });
    scriptJudge();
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

  // Main path (UC-5) with the write barrier (UC-1) and the trainer's reads (UC-3, reads half).
  // Catches: a changing call sent from a training tree — directly, from `run_code` of class write, from a `write` script or from
  //   `try_script` — or a question asked in it; a memory record written from it; a replay or judge that never runs or wakes the
  //   trainer; the user's own memory reaching the trainer; a read of a conversation that is not the agent's past task;
  //   an activation that does not move the active version or writes no audit; a message to a replay that is not refused as missing;
  //   (trainer-continue AC-01.1, AC-03.2, AC-05.1, KD-4, KD-7) a message to the finished training refused or answered without a new
  //   spend window; `retrain` that starts no new round, builds on another version than the active one or makes a version of
  //   another agent; a round's outcome not summed up in its notice.
  it(
    'TR-1: start -> the trainer closes tasks 2 and 3 and proposes a version -> two replays write nothing outside and report -> the judge decides -> done -> the starter switches the version on -> a message to the finished training -> retrain -> round 2 makes version 4 of the same agent',
    async () => {
      const anya = await user(ownTrainers);
      const api = chatApi(harness.app, anya);
      const past = await agentWithPastTask(anya, 'main', {
        scripts: [NOTE_SCRIPT],
        pastCalls: [
          {
            tool: 'remember',
            args: {
              scope: 'user',
              description: SECRET_DESCRIPTION,
              text: SECRET_TEXT,
            },
          },
        ],
        baseCalls: [
          { tool: CREATE_NOTE, args: NOTE_ARGS },
          {
            tool: 'run_code',
            args: {
              description: 'A note by code',
              class: 'write',
              script: NOTE_CODE,
            },
          },
          { tool: 'script__note', args: {} },
          {
            tool: 'remember',
            args: { scope: 'agent', description: 'How', text: 'Like this' },
          },
        ],
      });
      const { record } = past;
      const sentBefore = sentTools();
      const memoryBefore = await agentMemory(anya, record.id);
      const trainer = harness.model.script(
        { task: trainerTask(record.name, 2) },
        [
          {
            calls: [
              {
                tool: 'read_past_task',
                args: { conversation: past.pastId },
              },
              // The chat of the past task is a conversation, but not a past task of the agent.
              {
                tool: 'read_past_task',
                args: { conversation: past.threadId },
              },
              {
                tool: 'try_script',
                args: {
                  name: 'note',
                  code: NOTE_CODE,
                  class: 'write',
                  owner: null,
                },
              },
            ],
          },
          { calls: [taskUpdate(2, 'completed')] },
          { calls: [taskUpdate(3, 'completed')] },
          {
            calls: [
              {
                tool: 'propose_version',
                args: {
                  prompt: past.prompts.proposed,
                  scripts: [NOTE_SCRIPT],
                  changes: CHANGES,
                },
              },
            ],
          },
          // Round 2, after the user's request
          { calls: [{ tool: 'retrain', args: {} }] },
          { calls: [taskUpdate(2, 'completed')] },
          { calls: [taskUpdate(3, 'completed')] },
          {
            calls: [
              {
                tool: 'propose_version',
                args: {
                  prompt: `${past.prompts.proposed} round 2`,
                  scripts: [NOTE_SCRIPT],
                  changes: ROUND_2_CHANGES,
                },
              },
            ],
          },
        ],
      );

      const trainingId = await started(anya, record.id);
      const done = await untilTraining(anya, record.id, trainingId, 'done');

      // The result view of the starter
      expect(done).toMatchObject({
        baseVersion: 2,
        cappedAt: null,
        recommended: true,
        canActivate: true,
        activatedAt: null,
        activeVersion: 2,
        proposal: {
          version: 3,
          changes: CHANGES,
          explanation: null,
          base: { prompt: past.prompts.base },
          proposed: { prompt: past.prompts.proposed },
        },
      });
      expect(done.pool.map((task) => task.status)).toEqual(
        Array(6).fill('completed'),
      );
      expect(done.comparisons).toHaveLength(1);
      expect(done.comparisons[0]).toMatchObject({
        verdict: 'proposed_better',
        reason: expect.stringMatching(
          /^The proposed report is clearer\. \((first run: proposed version; second run: base version|first run: base version; second run: proposed version)\)$/,
        ),
      });
      expect(trainer.calls).toHaveLength(4);

      // The tree: the trainer, two replays and the judge of their pair, each ended with its answer; nobody was asked
      const conversation = await api.history(trainingId);
      expect(conversation.decisions).toEqual([]);
      const children = treeOf(conversation.agents).filter(
        (agent) => agent.agentId !== trainingId,
      );
      const replays = children.filter((agent) => agent.name !== JUDGE_NAME);
      expect(replays.map((replay) => replay.status)).toEqual([
        'completed',
        'completed',
      ]);
      expect(
        children
          .filter((agent) => agent.name === JUDGE_NAME)
          .map((judge) => judge.status),
      ).toEqual(['completed']);
      const baseId = done.comparisons[0]?.base?.conversationId ?? '';
      const proposedId = done.comparisons[0]?.proposed?.conversationId ?? '';
      expect(new Set([baseId, proposedId])).toEqual(
        new Set(replays.map((replay) => replay.agentId)),
      );

      // The write barrier: nothing changing reached the back office, every way ended `recorded`
      expect(sentTools().slice(sentBefore.length)).toEqual([]);
      const baseEntries = (await api.agentPage(baseId)).entries;
      expect(
        toolResults(baseEntries, 'create_incident_note').map(
          (result) => result.outcome,
        ),
      ).toEqual(['recorded']);
      // Inside code the call throws with the outcome `recorded`, which each script returns.
      expect(
        ['run_code', 'script__note'].map(
          (tool) => toolResults(baseEntries, tool)[0]?.text,
        ),
      ).toEqual(['recorded', 'recorded']);
      // A training tree writes no memory: the replay's `remember` leaves the agent's memory as it was.
      expect(await agentMemory(anya, record.id)).toEqual(memoryBefore);
      const trainerEntries = conversation.entries;
      expect(toolResults(trainerEntries, 'try_script')[0]?.recorded).toEqual([
        CREATE_NOTE,
      ]);

      // The trainer's reads: the past task without the user's memory; a conversation that is not one refused
      const [read, foreign] = toolResults(trainerEntries, 'read_past_task');
      expect(read?.outcome).toBe('success');
      expect(read?.text).toContain(PAST_REPORT);
      // The past run's own memory call is listed, without its record.
      expect(read?.text).toContain('"scope": "user"');
      expect(read?.text).not.toContain(SECRET_DESCRIPTION);
      expect(read?.text).not.toContain(SECRET_TEXT);
      expect(foreign).toMatchObject({
        outcome: 'refused',
        refusalReason: 'invalid_arguments',
      });

      // A replay takes no message: it answers as a missing agent
      const toReplay = await expectError(
        api.raw('post', `/agents/${baseId}/messages`, {
          text: 'more',
          sendKey: randomUUID(),
        }),
        404,
      );
      expect(toReplay.errorCode).toBe('AGENT_NOT_FOUND');

      // Activation: the active version moves to 3, one audit record
      const activated = await expectBody(
        apiRequest(
          harness.app,
          anya,
          'post',
          `/library/${record.id}/training/${trainingId}/activate`,
        ),
        200,
        TrainingActivatedSchema,
      );
      expect(activated.version).toBe(3);
      expect((await getRecord(harness.app, anya, record.id)).version).toBe(3);
      expect(
        (await auditOfRecord(harness.pool, record.id)).filter(
          (event) => event.kind === 'training_activate',
        ),
      ).toEqual([
        expect.objectContaining({
          actor: anya.id,
          before: { version: 2 },
          after: { version: 3, trainingId },
          outcome: 'ok',
        }),
      ]);

      // A message to the finished training is taken and opens a new spend window: the spend so far plus the settings' cap
      const capUsd = await settingsCapUsd();
      const spentBefore = (await trainingView(anya, record.id, trainingId))
        .spentUsd;
      await api.send(trainingId, 'Train it again, please.');
      const reopened = await trainingView(anya, record.id, trainingId);
      expect(reopened.capUsd).toBeCloseTo(spentBefore + capUsd, 6);
      expect(reopened.cappedAt).toBeNull();

      // retrain: round 2 on the active version 3 proposes version 4 of the same agent; each round is summed up in a notice
      const second = await waitFor(
        () => trainingView(anya, record.id, trainingId),
        (view) => view.round === 2 && view.status === 'done',
        `round 2 of training ${trainingId} to be done`,
        60_000,
      );
      expect(second).toMatchObject({
        agent: { id: record.id },
        round: 2,
        baseVersion: 3,
        activeVersion: 3,
        proposal: { version: 4, changes: ROUND_2_CHANGES },
      });
      expect(second.comparisons).toHaveLength(1);
      expect(trainer.calls).toHaveLength(8);
      expect((await getRecord(harness.app, anya, record.id)).version).toBe(3);
      expect(
        (await api.history(trainingId)).entries.flatMap((entry) =>
          entry.kind === 'notice' && entry.content.trainingRound
            ? [entry.content.trainingRound.version]
            : [],
        ),
      ).toEqual([3, 4]);
    },
    TEST_TIMEOUT_MS,
  );

  // Ordering case of the pool: the trainer closes its proposal task without a version; its first model call fails and is retried.
  // Catches: a training that waits forever or starts replays without a version; an explanation that is not the closing answer's text; no feed line for it;
  //   (trainer-continue AC-02.1, KD-1) a failed trainer whose retry is refused or not offered.
  it(
    'TR-2: the trainer fails -> its retry is taken -> task 4 closed without a version -> done at once, no replays, the explanation is the text of that answer',
    async () => {
      const anya = await user(ownTrainers);
      const { record } = await agentWithPastTask(anya, 'no-version');
      const explanation = 'Nothing to improve: every past task is solved.';
      harness.model.script({ task: trainerTask(record.name, 2) }, [
        { calls: [taskUpdate(2, 'completed')] },
        modelError(),
        { calls: [taskUpdate(3, 'completed')] },
        { text: explanation, calls: [taskUpdate(4, 'completed')] },
      ]);

      const trainingId = await started(anya, record.id);
      await untilTraining(anya, record.id, trainingId, 'failed');
      const api = chatApi(harness.app, anya);
      expect((await api.history(trainingId)).chat).toMatchObject({
        status: 'failed',
        retryable: true,
      });
      expect(
        (await api.raw('post', `/threads/${trainingId}/retry`)).status,
      ).toBe(202);
      const done = await untilTraining(anya, record.id, trainingId, 'done');

      expect(done).toMatchObject({
        proposal: { version: null, explanation },
        recommended: null,
        canActivate: false,
      });
      expect(done.comparisons.map((element) => element.base)).toEqual([null]);
      expect(done.pool.map((task) => task.status)).toEqual(
        Array(6).fill('completed'),
      );
      expect(await chatApi(harness.app, anya).threadAgents(trainingId)).toEqual(
        [],
      );
      // The feed's line of a training without a version.
      expect(
        (await api.history(trainingId)).entries.filter(
          (entry) =>
            entry.kind === 'notice' && entry.content.trainingRound === null,
        ),
      ).toHaveLength(1);
    },
    TEST_TIMEOUT_MS,
  );

  // UC-2: the spend cap.
  // Catches: a model call made after the ledger passed the cap; a cap mark missing or written twice; a tree left running at the cap;
  //   (trainer-continue AC-05.1, AC-05.2) a message after the cap refused, or taken without a new window over the spend so far.
  it(
    'TR-3: the first trainer answer passes the cap -> no further model call in the tree, capped_at set, the training stopped; a message then opens a new window and calls the trainer again',
    async () => {
      const anya = await user(ownTrainers);
      const { record } = await agentWithPastTask(anya, 'cap');
      const revived = createLatch();
      // 1 000 000 input tokens above the long-context threshold: 0,5 USD, past the lowest cap of 0,1 USD.
      const trainer = harness.model.script(
        { task: trainerTask(record.name, 2) },
        [
          {
            calls: [taskUpdate(2, 'completed')],
            usage: { inputTokens: 1_000_000, outputTokens: 10 },
          },
        ],
        { thereafter: { latch: revived, calls: [taskUpdate(3, 'completed')] } },
      );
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
          }),
          200,
          SelfLearningSettingsSchema,
        );
      await putCap(0.1);
      let trainingId: string;
      try {
        trainingId = await started(anya, record.id);
      } finally {
        await putCap(settings.trainingCapUsd);
      }

      const stopped = await untilTraining(
        anya,
        record.id,
        trainingId,
        'stopped',
      );
      expect(stopped.capUsd).toBe(0.1);
      expect(stopped.cappedAt).not.toBeNull();
      expect(stopped.spentUsd).toBeGreaterThanOrEqual(0.1);
      expect(trainer.calls).toHaveLength(1);
      // A later view gives the same mark and no new call happened.
      expect((await trainingView(anya, record.id, trainingId)).cappedAt).toBe(
        stopped.cappedAt,
      );
      expect(trainer.calls).toHaveLength(1);

      // A message: the window is the spend so far plus the settings' cap, the mark cleared, and the trainer's model is called again
      const api = chatApi(harness.app, anya);
      await api.send(trainingId, 'Go on, please.');
      const reopened = await trainingView(anya, record.id, trainingId);
      expect(reopened.capUsd).toBeCloseTo(
        stopped.spentUsd + settings.trainingCapUsd,
        6,
      );
      expect(reopened.cappedAt).toBeNull();
      await revived.reached();
      await api.stopAgent(trainingId);
      await untilTraining(anya, record.id, trainingId, 'stopped');
      revived.open();
    },
    TEST_TIMEOUT_MS,
  );

  // UC-4: one trainer per agent, and the trainer's root as a conversation.
  // Catches: two trainers of one agent from concurrent starts; a trainer that takes a message or a restart; a stop by another
  //   user; a key that stays taken after a stop.
  it(
    'TR-4: two concurrent starts -> one trainer, the other TRAINING_RUNNING; the trainer takes no message or restart; only its starter stops it; a new start then succeeds',
    async () => {
      const anya = await user(ownTrainers);
      await pluginLeads.add(anya);
      const boris = await user(anyTrainers);
      // A plugin's agent is in the panel, so Boris, who may train any agent there, may train this one too (plugins KD-7, KD-8).
      const { record } = await agentWithPastTask(anya, 'one', {
        plugin: { recipients: [] },
      });
      const held = createLatch();
      harness.model.script({ task: trainerTask(record.name, 2) }, [], {
        thereafter: { latch: held, calls: [taskUpdate(2, 'completed')] },
      });

      const responses = await Promise.all([
        startTraining(anya, record.id),
        startTraining(anya, record.id),
      ]);
      expect(
        responses.map((response) => response.status).sort((a, b) => a - b),
      ).toEqual([201, 409]);
      const refused = responses.find((response) => response.status === 409);
      expect(refused?.body.errorCode).toBe('TRAINING_RUNNING');
      const trainingId = TrainingStartedSchema.parse(
        responses.find((response) => response.status === 201)?.body,
      ).trainingId;
      const state = await expectBody(
        apiRequest(harness.app, anya, 'get', `/library/${record.id}/training`),
        200,
        TrainingStateSchema,
      );
      expect(state.running?.id).toBe(trainingId);
      // FR-15: the running training stays on the card of everyone who may train the agent
      const borisState = await expectBody(
        apiRequest(harness.app, boris, 'get', `/library/${record.id}/training`),
        200,
        TrainingStateSchema,
      );
      expect(borisState.running).toMatchObject({
        id: trainingId,
        startedByMe: false,
      });

      const anyaApi = chatApi(harness.app, anya);
      for (const [path, body] of [
        [
          `/agents/${trainingId}/messages`,
          { text: 'more', sendKey: randomUUID() },
        ],
        [`/agents/${trainingId}/restart`, undefined],
      ] as const) {
        const error = await expectError(anyaApi.raw('post', path, body), 404);
        expect(error.errorCode).toBe('AGENT_NOT_FOUND');
      }
      // Boris may train this agent, but the trainer is Anya's: no other check keeps a non-owner off a training root.
      await expectError(
        chatApi(harness.app, boris).raw('post', `/agents/${trainingId}/stop`),
        404,
      );
      await anyaApi.stopAgent(trainingId);
      await untilTraining(anya, record.id, trainingId, 'stopped');

      const again = await started(anya, record.id);
      expect(again).not.toBe(trainingId);
      await anyaApi.stopAgent(again);
      await untilTraining(anya, record.id, again, 'stopped');
    },
    TEST_TIMEOUT_MS,
  );

  // UC-3: rights and isolation at the routes, and the activation guard (scripts DC-2); plugins KD-7: a plugin's agent is trained by
  //   its lead, never by one it was given to.
  // Catches: a training open to a user without the right, or to a recipient of a plugin who may train his own agents (the
  //   plugin's agent taken for his); a non-starter who reads the result (UC-8, FR-15) or switches the version on; a training read
  //   through another agent's address; an activation over a base the lead has replaced, or one that moves the pointer anyway; a
  //   start with nothing to compare, or one that compares a past task whose run called a tool the starter has no right to
  //   (isolation between users).
  it(
    "TR-5: the plugin's lead trains its agent, its recipients get 403 even with trainOwn; trainAny opens it in the panel; a non-starter gets 404, no last result and no activation; another agent's training is 404; a stale base is refused and moves nothing; no past tasks, or only ones calling a tool the starter is denied, is 409",
    async () => {
      const anya = await user(ownTrainers);
      await pluginLeads.add(anya);
      const boris = await user(anyTrainers);
      const gleb = await user(plain);
      const dina = await user(ownTrainers);
      // The only past task called a tool Boris is denied: it is no past task of a training he starts.
      const { record, prompts } = await agentWithPastTask(anya, 'rights', {
        pastCalls: [{ tool: GET_ORDER, args: { orderId: NOTE_ARGS.orderId } }],
        plugin: { recipients: [gleb, dina] },
      });
      await grantTo(
        harness.app,
        admin,
        { userId: boris.id },
        {
          effect: 'deny',
          target: {
            kind: 'tool',
            server: BACKOFFICE_SERVER,
            tool: 'get_order',
          },
        },
      );
      harness.model.script({ task: trainerTask(record.name, 2) }, [
        {
          calls: [
            {
              tool: 'propose_version',
              args: {
                prompt: prompts.proposed,
                scripts: [],
                changes: CHANGES,
              },
            },
          ],
        },
      ]);
      const trainingId = await started(anya, record.id);
      await untilTraining(anya, record.id, trainingId, 'done');

      // Recipients see the agent but do not lead the plugin: the state says so, the start is 403 — with or without trainOwn
      for (const recipient of [gleb, dina]) {
        const recipientState = await expectBody(
          apiRequest(
            harness.app,
            recipient,
            'get',
            `/library/${record.id}/training`,
          ),
          200,
          TrainingStateSchema,
        );
        expect(recipientState).toMatchObject({
          canTrain: false,
          lastFinished: null,
        });
        expect(
          (await expectError(startTraining(recipient, record.id), 403))
            .errorCode,
        ).toBe('TRAINING_FORBIDDEN');
      }

      // Boris may train any agent in the panel: the result is the starter's alone (FR-15) — not found, not on his card, not his to switch on
      expect(
        (
          await expectError(
            apiRequest(
              harness.app,
              boris,
              'get',
              `/library/${record.id}/training/${trainingId}`,
            ),
            404,
          )
        ).errorCode,
      ).toBe('TRAINING_NOT_FOUND');
      const borisState = await expectBody(
        apiRequest(harness.app, boris, 'get', `/library/${record.id}/training`),
        200,
        TrainingStateSchema,
      );
      expect(borisState).toMatchObject({ canTrain: true, lastFinished: null });
      const activatePath = `/library/${record.id}/training/${trainingId}/activate`;
      expect(
        (
          await expectError(
            apiRequest(harness.app, boris, 'post', activatePath),
            403,
          )
        ).errorCode,
      ).toBe('TRAINING_FORBIDDEN');
      expect(
        (await expectError(startTraining(boris, record.id), 409)).errorCode,
      ).toBe('TRAINING_NO_PAST_TASKS');

      // Another agent's address does not reach this training
      const other = await createRecord(
        harness.app,
        anya,
        trainedAgentBody(recordName('Another agent'), promptsOf('other')),
      );
      expect(
        (
          await expectError(
            apiRequest(
              harness.app,
              anya,
              'get',
              `/library/${other.id}/training/${trainingId}`,
            ),
            404,
          )
        ).errorCode,
      ).toBe('TRAINING_NOT_FOUND');
      // ... and an agent without past tasks has nothing to compare
      expect(
        (await expectError(startTraining(anya, other.id), 409)).errorCode,
      ).toBe('TRAINING_NO_PAST_TASKS');

      // The lead saves a new version: the activation is stale and the active version stays the saved one
      const current = await getRecord(harness.app, anya, record.id);
      const saved = await saveVersion(anya, current, {
        prompt: `${prompts.base} v4`,
      });
      expect(
        (
          await expectError(
            apiRequest(harness.app, anya, 'post', activatePath),
            409,
          )
        ).errorCode,
      ).toBe('TRAINING_BASE_CHANGED');
      const after = RecordDetailSchema.parse(
        await getRecord(harness.app, anya, record.id),
      );
      expect([
        after.version,
        after.kind === 'deep_agent' && after.content.prompt,
      ]).toEqual([saved.version, `${prompts.base} v4`]);
      expect(
        (await auditOfRecord(harness.pool, record.id)).filter(
          (event) => event.kind === 'training_activate',
        ),
      ).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
