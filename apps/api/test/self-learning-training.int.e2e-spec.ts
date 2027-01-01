import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  conversationMessages,
  createLatch,
  modelError,
  type AgentTurnMessage,
  type Latch,
  type RecordedModelCall,
  type ScriptedAnswer,
  type ScriptedReply,
} from '@overture-os/agents/testing';
import {
  AgentMemoryViewSchema,
  BUILTIN_NAMES,
  JUDGE_BUILTIN_KEY,
  pinnedRecordIds,
  RecordDetailSchema,
  TrainingStartedSchema,
  TrainingStateSchema,
  type AgentMemoryView,
  type CreateRecordBody,
  type DeepAgentBodyContent,
  type RecordDetail,
  type Script,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
  type RunRole,
} from './support/access';
import { chatApi, expectBody, expectError } from './support/api';
import {
  createTestApp,
  sentTools,
  type TestApp,
} from './support/createTestApp';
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
import { createProject } from './support/projects';
import {
  briefTask,
  startDeepAgentInChat,
  toolResultsOf,
  treeOf,
  untilAgentStatus,
} from './support/record-tools';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  type Session,
} from './support/session';
import {
  activateCall,
  hypothesisOf,
  judgeReplyOf,
  trainingView,
  untilTraining,
} from './support/training';

const TEST_TIMEOUT_MS = 300_000;
const MODEL = runModel('haiku-training');
/** The name of the judge's runs: its built-in record's. */
const JUDGE_NAME = BUILTIN_NAMES[JUDGE_BUILTIN_KEY];

const CREATE_NOTE = `mcp__${BACKOFFICE_SERVER}__create_incident_note`;
const NOTE_ARGS = { orderId: 'ord-0000a001', text: 'from a replay' };

/** Code that calls the changing tool and returns how the call ended: `recorded` in a training tree. */
const NOTE_CODE = [
  `try { await callTool(${JSON.stringify(CREATE_NOTE)}, ${JSON.stringify(NOTE_ARGS)}); return "sent"; }`,
  'catch (error) { return error.outcome; }',
].join('\n');

const NOTE_SCRIPT: Script = {
  name: 'note',
  description: 'Writes the incident note of the order',
  inputFields: [],
  outputFields: null,
  code: NOTE_CODE,
  class: 'write',
  owner: null,
};

/** The past tasks of a trained agent. */
const PAST_TASKS = 2;

const PAST_REPORT = 'Report of the past run.';
const BASE_REPORT = 'Report of the base.';
const PROPOSED_REPORT = 'Report of the proposed version.';
const CHANGES = 'A shorter prompt, the same script.';
const CRITERION = 'The report is of the proposed version.';

/** A description and a text of the user's memory the past run writes: the trainer never sees them. */
const SECRET_DESCRIPTION = 'Preference of Anya zx81';
const SECRET_TEXT = 'Anya likes reports as tables qq42';

/** The trainer's first task, as the start writes it. */
function trainerTask(name: string, version: number): string {
  return `Train the agent "${name}": its active version is ${version}.`;
}

/** A check of version 3 against the base on the past tasks. */
function checkCall(pastIds: readonly string[]) {
  return {
    tool: 'check_versions',
    args: {
      versions: [3],
      compareWith: 2,
      tasks: pastIds.map((conversation) => ({
        conversation,
        criteria: [CRITERION],
      })),
    },
  };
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
 * base's run makes `baseCalls` first, the proposed version answers at once or, with `proposedLatch`, once it opens.
 */
function deepAgentReply(
  prompts: Prompts,
  calls: {
    readonly past?: ScriptedAnswer['calls'];
    readonly base?: ScriptedAnswer['calls'];
    readonly proposedLatch?: Latch;
  } = {},
): ScriptedReply {
  return (messages: readonly AgentTurnMessage[], call: RecordedModelCall) => {
    const first = conversationMessages(messages).at(-1)?.role === 'user';
    if (call.instructions.includes(prompts.proposed)) {
      return {
        text: PROPOSED_REPORT,
        ...(calls.proposedLatch && { latch: calls.proposedLatch }),
      };
    }

    const own = call.instructions.includes(prompts.past)
      ? { calls: calls.past, report: PAST_REPORT }
      : { calls: calls.base, report: BASE_REPORT };

    return !first || own.calls === undefined
      ? { text: own.report }
      : { calls: own.calls };
  };
}

let harness: TestApp;
let admin: Session;
/** Authors who may train their own agents and use the back office. */
let ownTrainers: RunRole;
/** Holders of the right to train any agent in the panel. */
let anyTrainers: RunRole;
/** Users with no training right. */
let plain: RunRole;
/** Holders of the right to lead plugins, with no training right of their own. */
let pluginLeads: RunRole;
let restoreModels: (() => Promise<void>) | undefined;
let restoreBuiltins: (() => Promise<void>) | undefined;
const made = { users: [] as string[], roles: [] as string[] };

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

  if (Object.keys(rights).length > 0) {
    await apiRequest(
      harness.app,
      admin,
      'patch',
      `/admin/roles/${role.id}`,
      rights,
    ).expect(200);
  }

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
  content: Partial<DeepAgentBodyContent>,
): Promise<RecordDetail> {
  if (record.kind !== 'deep_agent') throw new Error('not a deep agent');

  return putRecord(harness.app, author, record.id, {
    kind: 'deep_agent',
    name: record.name,
    description: record.description,
    version: record.version,
    content: {
      ...record.content,
      skills: pinnedRecordIds(record.content.skills),
      ...content,
    },
  });
}

/**
 * A deep agent of `author` with `PAST_TASKS` completed past tasks run on its past prompt, then saved as the base
 * version (version 2,
 * its prompt `prompts.base`, `scripts`). Returns the record at version 2, the past tasks and the last one's conversation. With
 * `plugin` the agent is
 * a plugin's record: `author`, who must lead plugins, copies his agent into a plugin of his, releases it, gives it to
 * `plugin.recipients`, and he and they turn it on; the past tasks are the author's runs of the plugin's copy, which
 * is returned.
 */
async function agentWithPastTasks(
  author: Session,
  tag: string,
  options: {
    readonly scripts?: readonly Script[];
    readonly pastCalls?: ScriptedAnswer['calls'];
    readonly baseCalls?: ScriptedAnswer['calls'];
    readonly proposedLatch?: Latch;
    readonly plugin?: { readonly recipients: readonly Session[] };
  } = {},
): Promise<{
  readonly record: RecordDetail;
  readonly prompts: Prompts;
  readonly pastIds: readonly string[];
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
      ...(options.proposedLatch && { proposedLatch: options.proposedLatch }),
    }),
  });

  const api = chatApi(harness.app, author);
  let threadId = '';
  const pastIds: string[] = [];

  for (let number = 1; number <= PAST_TASKS; number += 1) {
    const past = await startDeepAgentInChat(harness.model, api, {
      record: { id: created.id, name: listedNameOf(created) },
      question,
      chatTask: `Start ${number} ${prompts.past}`,
    });

    await untilAgentStatus(api, past.threadId, past.deepAgentId, 'completed');
    threadId = past.threadId;
    pastIds.push(past.deepAgentId);
  }

  const record = await saveVersion(author, created, {
    prompt: prompts.base,
    scripts: [...(options.scripts ?? [])],
  });

  return {
    record,
    prompts,
    pastIds,
    threadId,
  };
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
    { language: 'en' },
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

function untilStopped(session: Session, trainingId: string) {
  return untilTraining(
    harness.app,
    session,
    trainingId,
    (view) => view.status === 'stopped',
    'stopped',
  );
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

/** The judge of every check, by the name of its built-in agent: only the proposed version's report is good. */
function scriptJudge(): void {
  harness.model.script({ agent: JUDGE_NAME }, [], {
    thereafter: judgeReplyOf((answer) => answer.includes(PROPOSED_REPORT)),
  });
}

async function user(role: RunRole): Promise<Session> {
  const session = await createUser(harness.app, admin);
  made.users.push(session.id);
  await role.add(session);
  return session;
}

describe('self-learning / training - the trainer changes nothing outside, keeps to its rights, and its version is switched on by its starter only', () => {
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

  // Main path with the write barrier and the trainer's reads.
  // Catches: a changing call sent from a training tree - directly, from `run_code` of class write, from a `write`
  //   script or from `try_script` -, or a question asked in it; a memory record written from it; a check whose report
  //   never wakes the trainer; the user's own memory reaching the trainer; a read of a conversation that is not the
  //   agent's past task; an activation that does not move the active version or
  //   writes no audit; a message to a run of a check taken; a message to a finished training refused.
  it(
    'start -> the trainer reads, proposes version 3 and checks it in the background -> nothing leaves, the judge assesses -> the report wakes the trainer -> a message of the starter revives it -> it switches the version on',
    async () => {
      const anya = await user(ownTrainers);
      const api = chatApi(harness.app, anya);

      const past = await agentWithPastTasks(anya, 'main', {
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
      const sentBefore = sentTools(harness);
      const memoryBefore = await agentMemory(anya, record.id);

      const trainer = harness.model.script(
        { task: trainerTask(record.name, 2) },
        [
          {
            calls: [
              {
                tool: 'read_past_task',
                args: { conversation: past.pastIds[0] },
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
          {
            calls: [
              {
                tool: 'propose_version',
                args: {
                  prompt: past.prompts.proposed,
                  scripts: [NOTE_SCRIPT],
                  hypothesis: hypothesisOf(CHANGES),
                },
              },
            ],
          },
          { calls: [checkCall(past.pastIds)] },
          { text: 'Version 3 is being checked.' },
          { text: 'Version 3 meets what version 2 misses.' },
          { calls: [activateCall(9), activateCall(1), activateCall(3)] },
          { text: 'Version 3 is active.' },
        ],
      );

      const trainingId = await started(anya, record.id);

      const done = await untilTraining(
        harness.app,
        anya,
        trainingId,
        (view) => view.status === 'completed',
        'completed',
      );

      // The result view of the starter
      expect(done).toMatchObject({
        description: null,
        activeVersion: 2,
        agent: { id: record.id, content: { prompt: past.prompts.base } },
        versions: [
          { number: 2, hypothesis: null },
          {
            number: 3,
            hypothesis: hypothesisOf(CHANGES),
            texts: { prompt: past.prompts.proposed },
          },
        ],
        checks: [
          {
            number: 1,
            status: 'completed',
            versions: [3],
            compareWith: 2,
            tasksChanged: false,
            progress: {
              runs: 2 * PAST_TASKS,
              runsEnded: 2 * PAST_TASKS,
              tasks: PAST_TASKS,
              tasksAssessed: PAST_TASKS,
            },
          },
        ],
      });

      const check = done.checks[0]!;

      expect(
        check.comparisons[0]?.rows.find((row) => row.key === 'criteria'),
      ).toMatchObject({ base: 0, version: PAST_TASKS, change: 'gain' });

      expect(
        check.tasks.map(({ answers }) =>
          answers.map(({ assessment }) => assessment?.kind),
        ),
      ).toEqual(Array(PAST_TASKS).fill(['assessed', 'assessed']));

      expect(trainer.calls).toHaveLength(5);

      // The tree: the check, a run of both versions on each past task and its judge, each ended with its answer; nobody was asked
      const conversation = await api.history(trainingId);
      expect(conversation.decisions).toEqual([]);

      const children = treeOf(conversation.agents).filter(
        (agent) => agent.agentId !== trainingId && agent.agentId !== check.id,
      );

      const replays = children.filter((agent) => agent.name !== JUDGE_NAME);

      expect(replays.map((replay) => replay.status)).toEqual(
        Array(2 * PAST_TASKS).fill('completed'),
      );

      expect(
        children
          .filter((agent) => agent.name === JUDGE_NAME)
          .map((judge) => judge.status),
      ).toEqual(Array(PAST_TASKS).fill('completed'));

      const baseId = check.tasks[0]?.answers[1]?.conversationId ?? '';

      expect(
        new Set(
          check.tasks.flatMap(({ answers }) =>
            answers.map(({ conversationId }) => conversationId),
          ),
        ),
      ).toEqual(new Set(replays.map((replay) => replay.agentId)));

      // The write barrier: nothing changing reached the back office, every way ended `recorded`
      expect(sentTools(harness).slice(sentBefore.length)).toEqual([]);
      const baseEntries = (await api.agentPage(baseId)).entries;

      expect(
        toolResultsOf(baseEntries, 'create_incident_note').map(
          (result) => result.outcome,
        ),
      ).toEqual(['recorded']);

      // Inside code the call throws with the outcome `recorded`, which each script returns.
      expect(
        ['run_code', 'script__note'].map(
          (tool) => toolResultsOf(baseEntries, tool)[0]?.text,
        ),
      ).toEqual(['recorded', 'recorded']);

      // A training tree writes no memory: the replay's `remember` leaves the agent's memory as it was.
      expect(await agentMemory(anya, record.id)).toEqual(memoryBefore);
      const trainerEntries = conversation.entries;

      expect(toolResultsOf(trainerEntries, 'try_script')[0]?.recorded).toEqual([
        CREATE_NOTE,
      ]);

      // The trainer's reads: the past task without the user's memory; a conversation that is not one refused
      const [read, foreign] = toolResultsOf(trainerEntries, 'read_past_task');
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

      // The starter asks for the version: a missing one is refused, an old one of no check and the checked one become active
      await api.send(trainingId, 'Switch version 3 on, please.');
      await trainer.called(7);

      const revived = await untilTraining(
        harness.app,
        anya,
        trainingId,
        (view) => view.status === 'completed',
        'completed again',
      );

      expect(
        toolResultsOf(
          (await api.history(trainingId)).entries,
          'activate_version',
        ).map((result) => result.outcome),
      ).toEqual(['refused', 'success', 'success']);

      expect(revived).toMatchObject({ activeVersion: 3 });
      expect((await getRecord(harness.app, anya, record.id)).version).toBe(3);

      // The start is audited: who started the training and of which agent
      expect(
        (await auditOfRecord(harness.pool, record.id)).filter(
          (event) => event.kind === 'training_start',
        ),
      ).toEqual([
        expect.objectContaining({
          actor: anya.id,
          after: { trainingId },
          outcome: 'ok',
        }),
      ]);

      expect(
        (await auditOfRecord(harness.pool, record.id)).filter(
          (event) => event.kind === 'training_activate',
        ),
      ).toEqual([
        expect.objectContaining({
          actor: anya.id,
          before: { version: 2 },
          after: { version: 1, trainingId },
          outcome: 'ok',
        }),
        expect.objectContaining({
          actor: anya.id,
          before: { version: 1 },
          after: { version: 3, trainingId },
          outcome: 'ok',
        }),
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a trainer that stays silent while a check runs; runs that go on and cost money after the check is stopped; a
  //   stopped check that is told as a comparison or opens a turn of its own.
  it(
    'the trainer answers its starter while a check runs -> asked to, it stops the check with its runs -> nothing more comes of the check',
    async () => {
      const anya = await user(ownTrainers);
      const api = chatApi(harness.app, anya);
      const held = createLatch();

      const { record, prompts, pastIds } = await agentWithPastTasks(
        anya,
        'stop',
        { proposedLatch: held },
      );

      let checkId = '';

      const trainer = harness.model.script(
        { task: trainerTask(record.name, 2) },
        [
          {
            calls: [
              {
                tool: 'propose_version',
                args: {
                  prompt: prompts.proposed,
                  scripts: [],
                  hypothesis: hypothesisOf(CHANGES),
                },
              },
            ],
          },
          { calls: [checkCall(pastIds)] },
          { text: 'Version 3 is being checked.' },
          { text: 'The check still runs.' },
          () => ({
            calls: [{ tool: 'stop_agent', args: { agentId: checkId } }],
          }),
          { text: 'The check is stopped.' },
        ],
      );

      const trainingId = await started(anya, record.id);
      await held.reached(PAST_TASKS);
      await trainer.called(3);
      await api.send(trainingId, 'How is it going?');

      await waitFor(
        () => api.history(trainingId),
        ({ entries }) =>
          JSON.stringify(entries).includes('The check still runs.'),
        'the answer during the check',
      );

      const [running] = (await trainingView(harness.app, anya, trainingId))
        .checks;

      expect(running).toMatchObject({ status: 'running', comparisons: [] });
      checkId = running!.id;
      await api.send(trainingId, 'Stop the check, please.');

      const done = await untilTraining(
        harness.app,
        anya,
        trainingId,
        (view) => view.status === 'completed',
        'completed',
      );

      expect(done.checks).toMatchObject([
        { status: 'stopped', comparisons: [] },
      ]);

      const { agents } = await api.history(trainingId);

      const runs = treeOf(agents).filter(
        ({ agentId }) => agentId !== trainingId && agentId !== checkId,
      );

      expect(runs.length).toBeGreaterThanOrEqual(PAST_TASKS);

      expect(
        runs.filter(({ status }) => status !== 'completed').length,
      ).toBeGreaterThanOrEqual(PAST_TASKS);

      expect(
        runs.filter(
          ({ status }) => status !== 'completed' && status !== 'stopped',
        ),
      ).toEqual([]);

      expect(trainer.calls).toHaveLength(6);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a failed trainer whose retry is refused or not offered; a training without a version that does not finish.
  it(
    'the trainer fails -> its retry is taken -> it ends with an explanation, no version and no check',
    async () => {
      const anya = await user(ownTrainers);
      const { record } = await agentWithPastTasks(anya, 'no-version');

      harness.model.script({ task: trainerTask(record.name, 2) }, [
        modelError(),
        { text: 'Nothing to improve: every past task is solved.' },
      ]);

      const trainingId = await started(anya, record.id);

      await untilTraining(
        harness.app,
        anya,
        trainingId,
        (view) => view.status === 'failed',
        'failed',
      );

      const api = chatApi(harness.app, anya);

      expect((await api.history(trainingId)).chat).toMatchObject({
        status: 'failed',
        retryable: true,
      });

      expect(
        (await api.raw('post', `/threads/${trainingId}/retry`)).status,
      ).toBe(202);

      expect(
        await untilTraining(
          harness.app,
          anya,
          trainingId,
          (view) => view.status === 'completed',
          'completed',
        ),
      ).toMatchObject({ versions: [], checks: [] });
    },
    TEST_TIMEOUT_MS,
  );

  // one trainer per agent, and the trainer's root as a conversation.
  // Catches: two trainers of one agent from concurrent starts; a trainer that takes a message or a restart; a stop by
  // another
  //   user; a key that stays taken after a stop.
  it(
    'two concurrent starts -> one trainer, the other TRAINING_RUNNING; the trainer takes no message or restart; only its starter stops it; a new start then succeeds',
    async () => {
      const anya = await user(ownTrainers);
      await pluginLeads.add(anya);
      const boris = await user(anyTrainers);

      // A plugin's agent is in the panel, so Boris, who may train any agent there, may train this one too.
      const { record } = await agentWithPastTasks(anya, 'one', {
        plugin: { recipients: [] },
      });

      const held = createLatch();

      harness.model.script({ task: trainerTask(record.name, 2) }, [], {
        thereafter: { latch: held, text: 'Done.' },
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

      // the running training stays on the card of everyone who may train the agent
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
      await untilStopped(anya, trainingId);

      const again = await started(anya, record.id);
      expect(again).not.toBe(trainingId);
      await anyaApi.stopAgent(again);
      await untilStopped(anya, again);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "the plugin's lead trains its agent, its recipients get 403 even with trainOwn; trainAny opens it in the panel; a non-starter gets 404, no last result and no word to the trainer; a version saved meanwhile does not stop the activation",
    async () => {
      const anya = await user(ownTrainers);
      await pluginLeads.add(anya);
      const boris = await user(anyTrainers);
      const gleb = await user(plain);
      const dina = await user(ownTrainers);

      const { record, prompts, pastIds } = await agentWithPastTasks(
        anya,
        'rights',
        { plugin: { recipients: [gleb, dina] } },
      );

      harness.model.script({ task: trainerTask(record.name, 2) }, [
        {
          calls: [
            {
              tool: 'propose_version',
              args: {
                prompt: prompts.proposed,
                scripts: [],
                hypothesis: hypothesisOf(CHANGES),
              },
            },
          ],
        },
        { calls: [checkCall(pastIds)] },
        { text: 'Version 3 is being checked.' },
        { text: 'Version 3 is better.' },
        { calls: [activateCall(3)] },
        { text: 'Version 3 is active.' },
      ]);

      const trainingId = await started(anya, record.id);

      await untilTraining(
        harness.app,
        anya,
        trainingId,
        (view) => view.status === 'completed',
        'completed',
      );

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

      // Boris may train any agent in the panel: the result is the starter's alone - not found, not on his card, and the trainer takes no word of his
      expect(
        (
          await expectError(
            apiRequest(harness.app, boris, 'get', `/trainings/${trainingId}`),
            404,
          )
        ).errorCode,
      ).toBe('TRAINING_NOT_FOUND');

      await expectError(
        chatApi(harness.app, boris).raw(
          'post',
          `/threads/${trainingId}/messages`,
          { text: 'Switch version 3 on.', sendKey: randomUUID() },
        ),
        404,
      );

      const borisState = await expectBody(
        apiRequest(harness.app, boris, 'get', `/library/${record.id}/training`),
        200,
        TrainingStateSchema,
      );

      expect(borisState).toMatchObject({ canTrain: true, lastFinished: null });

      // The lead saves a version of his own: the checked one may still be made active
      const current = await getRecord(harness.app, anya, record.id);

      await saveVersion(anya, current, { prompt: `${prompts.base} v4` });

      // A version Anya's training proposed does not exist for Boris's trainer
      const borisTraining = harness.model.script(
        { task: trainerTask(record.name, 4) },
        [{ calls: [activateCall(3)] }, { text: 'There is no version 3.' }],
      );

      const borisTrainingId = await started(boris, record.id);
      await borisTraining.called(2);

      await untilTraining(
        harness.app,
        boris,
        borisTrainingId,
        (view) => view.status === 'completed',
        'completed',
      );

      expect(
        toolResultsOf(
          (await chatApi(harness.app, boris).history(borisTrainingId)).entries,
          'activate_version',
        ).map((result) => result.outcome),
      ).toEqual(['refused']);

      await chatApi(harness.app, anya).send(
        trainingId,
        'Switch version 3 on, please.',
      );

      await untilTraining(
        harness.app,
        anya,
        trainingId,
        (view) => view.activeVersion === 3 && view.status === 'completed',
        'version 3 active',
      );

      const after = RecordDetailSchema.parse(
        await getRecord(harness.app, anya, record.id),
      );

      expect([
        after.version,
        after.kind === 'deep_agent' && after.content.prompt,
      ]).toEqual([3, prompts.proposed]);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: access to the project asked of the conversation's author, who sees it, instead of the starter of the training;
  //   a project's past task named in the trainer's list, read by its id or run in a check; a rule that also takes away
  //   the same author's past tasks outside projects.
  it(
    "the trainer of a starter who does not see the project never meets the past task of that project, and reads the same author's one outside projects",
    async () => {
      const anya = await user(ownTrainers);
      await pluginLeads.add(anya);
      const boris = await user(plain);

      const { record, prompts } = await agentWithPastTasks(anya, 'project', {
        plugin: { recipients: [boris] },
      });

      const borisApi = chatApi(harness.app, boris);
      const { id: projectId } = await createProject(borisApi, 'TR-6 closed');

      const pastOfBoris = async (place: { readonly projectId?: string }) => {
        const past = await startDeepAgentInChat(harness.model, borisApi, {
          record: { id: record.id, name: listedNameOf(record) },
          question: `Question ${prompts.past}`,
          chatTask: `Start ${randomUUID()}`,
          ...place,
        });

        await untilAgentStatus(
          borisApi,
          past.threadId,
          past.deepAgentId,
          'completed',
        );

        return past.deepAgentId;
      };

      const closed = await pastOfBoris({ projectId });
      const outside = await pastOfBoris({});

      harness.model.script({ task: trainerTask(record.name, 2) }, [
        {
          calls: [
            { tool: 'past_tasks', args: {} },
            { tool: 'read_past_task', args: { conversation: closed } },
            { tool: 'read_past_task', args: { conversation: outside } },
          ],
        },
        { text: 'Nothing to improve.' },
      ]);

      const trainingId = await started(anya, record.id);

      await untilTraining(
        harness.app,
        anya,
        trainingId,
        (view) => view.status === 'completed',
        'completed',
      );

      const { entries } = await chatApi(harness.app, anya).history(trainingId);
      const [list] = toolResultsOf(entries, 'past_tasks');
      expect(list?.text).toContain(outside);
      expect(list?.text).not.toContain(closed);

      expect(
        toolResultsOf(entries, 'read_past_task').map(({ outcome }) => outcome),
      ).toEqual(['refused', 'success']);
    },
    TEST_TIMEOUT_MS,
  );
});
