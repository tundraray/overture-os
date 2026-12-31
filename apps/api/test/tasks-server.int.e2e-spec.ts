import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createLatch } from '@overture-os/agents/testing';
import {
  ActivityListSchema,
  MANAGE_TASK_TOOL,
  START_AGENT_TOOL,
  TrackerRunsPageSchema,
  TrackerTaskListResponseSchema,
  TrackerTaskViewSchema,
  type ConversationView,
  type TrackerRunsPage,
  type TrackerTaskView,
} from '@overture-os/contracts';
import { Db } from '@overture-os/db';
import { waitFor } from '@overture-os/db/testing';
import { fixtureCallsOf } from '@overture-os/mcp-fixture';

import { ActivitiesService } from '../src/assistant/activities.service';
import { TaskRunsService } from '../src/tracker/task-runs.service';

import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import {
  answerOf,
  chatApi,
  expectBody,
  untilAnswered,
  type ChatApi,
} from './support/api';
import { chatReplies } from './support/chat-replies';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  agentBody,
  BUILTIN,
  createRecord,
  listedNameOf,
  pointBuiltinsAt,
  recordName,
  setPluginAudience,
  shareThroughPlugin,
} from './support/library';
import { BACKOFFICE_SERVER } from './support/mcp-servers';
import { toolResultsOf } from './support/record-tools';
import { createUser, seedSuperAdmin, type Session } from './support/session';

const TEST_TIMEOUT_MS = 180_000;
const MODEL = runModel('tasks');
const NOTE_TOOL = 'create_incident_note';

let harness: TestApp;

/** The pass the runtime runs on its timer, called directly at the given time. */
function passAt(iso: string): Promise<boolean> {
  vi.setSystemTime(iso);
  return harness.app.get(TaskRunsService).pass();
}

/** The body of a task that runs every day at 09:00 UTC. */
function dailyTask(instruction: string, fields: object = {}): object {
  return {
    instruction,
    agentId: null,
    when: {
      rule: { kind: 'daily', time: '09:00' },
      timeZone: 'UTC',
      endDate: null,
    },
    ...fields,
  };
}

/** The task routes as one user sees them. */
function tasksOf(api: ChatApi) {
  const get = (id: string): Promise<TrackerTaskView> =>
    expectBody(
      api.raw('get', `/tracker/tasks/${id}`),
      200,
      TrackerTaskViewSchema,
    );

  return {
    get,
    create: (body: object) =>
      expectBody(
        api.raw('post', '/tracker/tasks', body),
        201,
        TrackerTaskViewSchema,
      ),
    list: () =>
      expectBody(
        api.raw('get', '/tracker/tasks'),
        200,
        TrackerTaskListResponseSchema,
      ),
    runs: async (id: string): Promise<TrackerRunsPage['runs']> => {
      const page = await expectBody(
        api.raw('get', `/tracker/tasks/${id}/runs`),
        200,
        TrackerRunsPageSchema,
      );

      return page.runs;
    },
    /** Waits until the last run of the task has the answer `text`. */
    answered: (id: string, text: string) =>
      waitFor(
        () => get(id),
        ({ lastRun }) => lastRun?.answer?.text === text,
        `the run answered "${text}"`,
      ),
  };
}

/** The conversation the last run of the task wrote to. */
function chatOfLastRun({ lastRun }: TrackerTaskView): string {
  const id = lastRun?.conversation?.id;
  if (typeof id !== 'string') throw new Error('The last run has no chat');

  return id;
}

/** The user's messages of a conversation, each with the task that sent it. */
function messagesOf(view: ConversationView): unknown[] {
  return view.entries.flatMap((entry) =>
    entry.kind === 'task' || entry.kind === 'user_message'
      ? [
          {
            text: entry.content.text,
            sentBy: entry.content.trackerTaskId ?? 'user',
          },
        ]
      : [],
  );
}

const noteFor = (orderId: string) => ({ orderId, text: 'Charged twice' });

/** A scripted call that writes a note on the back office server. */
const noteCall = (orderId: string) => ({
  tool: `mcp__${BACKOFFICE_SERVER}__${NOTE_TOOL}`,
  args: noteFor(orderId),
});

/** How many times the note reached the server. */
const notesWritten = (orderId: string): number =>
  fixtureCallsOf(harness.fixtureLog.callLog, {
    tool: NOTE_TOOL,
    args: noteFor(orderId),
  }).length;

/**
 * Every case lives on days of its own, and the system time only moves forward. The days are in the past, because a run
 * counts for the state of its task only when the database wrote it after the time this suite set.
 */
describe('tasks and their runs (real AppModule + real Postgres, set system time)', () => {
  let admin: Session;
  let replies: ReturnType<typeof chatReplies>;
  let user: () => Promise<Session>;
  let restoreBuiltins: (() => Promise<void>) | undefined;
  let restoreModels: (() => Promise<void>) | undefined;
  const users: string[] = [];
  const roles: string[] = [];

  beforeAll(async () => {
    vi.setSystemTime('2025-01-06T08:00:00Z');

    harness = await createTestApp({
      workers: true,
      mcpServers: ['backoffice'],
    });

    harness.model.completeText({ text: 'Generated title' });
    replies = chatReplies(harness.model);
    admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);

    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: MODEL, ...HAIKU_TEST_PRICES },
    });

    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, MODEL);

    const role = await allowRole(harness.app, admin, {
      name: 'tasks',
      models: [MODEL],
      servers: [BACKOFFICE_SERVER],
    });

    roles.push(role.id);

    user = async () => {
      const session = await createUser(harness.app, admin);
      users.push(session.id);
      await role.add(session);
      return session;
    };
  }, TEST_TIMEOUT_MS);

  // Runs after the app is closed, so its workers never see the suite's rows at the real time.
  afterAll(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    if (harness === undefined) return;

    try {
      await restoreBuiltins?.();
      await restoreModels?.();
    } finally {
      await removeRunRows(harness.pool, { models: [MODEL], roles, users });
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  // Red if two passes at once send one term twice, if the run answers elsewhere than in the chat it was asked for in, or
  // if the answer never reaches the task.
  it(
    'a task asked for in a chat runs there once, though two passes meet, and is done with the answer',
    async () => {
      const api = chatApi(harness.app, await user());
      const tasks = tasksOf(api);

      replies.on('[ask]', { text: 'Scheduled.' }, [
        {
          calls: [
            {
              tool: MANAGE_TASK_TOOL,
              args: {
                action: 'create',
                title: 'Incident report',
                instruction: '[report] Send me the incidents',
                rule: { kind: 'once', date: '2025-01-06', time: '09:00' },
                timeZone: 'UTC',
                chat: 'this_conversation',
              },
            },
          ],
        },
      ]);

      const report = replies.on('[report]', { text: 'Two incidents.' });
      const { id: chat } = await api.createThread();
      await api.send(chat, '[ask] Report the incidents here at nine');
      await untilAnswered(api, chat, 'Scheduled.');
      const [created] = await tasks.list();
      if (created === undefined) throw new Error('The chat created no task');

      expect(created).toMatchObject({
        state: 'scheduled',
        nextRunAt: '2025-01-06T09:00:00.000Z',
        conversation: { id: chat, own: false },
      });

      await Promise.all([
        passAt('2025-01-06T09:00:01Z'),
        passAt('2025-01-06T09:00:01Z'),
      ]);

      expect(await tasks.answered(created.id, 'Two incidents.')).toMatchObject({
        state: 'done',
        nextRunAt: null,
        unread: true,
      });

      await passAt('2025-01-06T10:00:00Z');

      expect(await tasks.runs(created.id)).toMatchObject([
        {
          conversation: { id: chat },
          refusal: null,
          answer: { text: 'Two incidents.' },
        },
      ]);

      expect(messagesOf(await api.history(chat))).toEqual([
        { text: '[ask] Report the incidents here at nine', sentBy: 'user' },
        { text: '[report] Send me the incidents', sentBy: created.id },
      ]);

      expect(report.calls).toHaveLength(1);
    },
    TEST_TIMEOUT_MS,
  );

  // Red if runs share a chat or lose the chosen agent, if a run ends before the agent it started does, or if an agent
  // taken away from the owner still runs or leaves an empty chat behind.
  it(
    'a repeated task gives each run a chat of its own with its agent, and a run after the owner lost the agent is refused',
    async () => {
      const session = await user();
      const api = chatApi(harness.app, session);
      const tasks = tasksOf(api);

      const draft = await createRecord(
        harness.app,
        admin,
        agentBody(recordName('Digest writer'), { model: MODEL }),
      );

      const { plugin, records } = await shareThroughPlugin(
        harness.app,
        admin,
        [draft.id],
        { userIds: [session.id], enabledBy: [session] },
      );

      const [agent] = records;
      if (agent === undefined) throw new Error('The plugin has no agent');

      const startWriter = {
        calls: [
          {
            tool: START_AGENT_TOOL,
            args: {
              agent: listedNameOf(agent),
              description: 'digest',
              prompt: 'Collect the news of the day',
            },
          },
        ],
      };

      const started = { text: 'The writer has started.' };

      replies.on('[digest]', { text: 'Unexpected call.' }, [
        startWriter,
        started,
        { text: 'Digest of the first day.' },
        startWriter,
        started,
        { text: 'Digest of the second day.' },
      ]);

      const firstDay = createLatch();
      const secondDay = createLatch();

      const writer = harness.model.script(
        { task: 'Collect the news of the day' },
        [
          { text: 'News one.', latch: firstDay },
          { text: 'News two.', latch: secondDay },
        ],
      );

      vi.setSystemTime('2025-01-07T08:00:00Z');

      const { id } = await tasks.create(
        dailyTask('[digest] Write the digest', {
          agentId: agent.id,
          newChatPerRun: true,
        }),
      );

      const chats: string[] = [];

      for (const { now, writes, answer, nextRunAt } of [
        {
          now: '2025-01-07T09:00:01Z',
          writes: firstDay,
          answer: 'Digest of the first day.',
          nextRunAt: '2025-01-08T09:00:00.000Z',
        },
        {
          now: '2025-01-08T09:00:01Z',
          writes: secondDay,
          answer: 'Digest of the second day.',
          nextRunAt: '2025-01-09T09:00:00.000Z',
        },
      ]) {
        await passAt(now);
        const chat = chatOfLastRun(await tasks.get(id));
        chats.push(chat);

        // The chat has answered, but the agent it started still works for the run.
        const working = await untilAnswered(api, chat, started.text);

        expect(await tasks.get(id)).toMatchObject({
          state: 'in_progress',
          lastRun: { answer: null },
        });

        expect(working.entries[0]).toMatchObject({
          kind: 'task',
          content: {
            trackerTaskId: id,
            tools: [{ kind: 'agent', id: agent.id }],
          },
        });

        expect(working.agents).toMatchObject([
          { origin: { recordId: agent.id } },
        ]);

        writes.open();

        expect(await tasks.answered(id, answer)).toMatchObject({
          state: 'scheduled',
          nextRunAt,
        });
      }

      expect(new Set(chats).size).toBe(2);

      await setPluginAudience(harness.app, admin, plugin.id, {});
      const before = await api.listThreads();
      await passAt('2025-01-09T09:00:01Z');

      expect(await tasks.runs(id)).toMatchObject([
        { conversation: null, refusal: 'agent_unavailable', answer: null },
        { conversation: { id: chats[1] }, refusal: null },
        { conversation: { id: chats[0] }, refusal: null },
      ]);

      expect(await tasks.get(id)).toMatchObject({
        nextRunAt: '2025-01-10T09:00:00.000Z',
        lastRefusal: 'agent_unavailable',
      });

      expect(await api.listThreads()).toEqual(before);
      expect(writer.calls).toHaveLength(2);
    },
    TEST_TIMEOUT_MS,
  );

  // Red if a query of tasks, runs or activities forgets the owner, or if a request may name the chat a task writes to.
  it(
    "another user finds neither a task nor its runs nor an activity, changes none, and puts no task into the owner's chat",
    async () => {
      const annaSession = await user();
      const anna = chatApi(harness.app, annaSession);
      const boris = chatApi(harness.app, await user());
      replies.on('[anna]', { text: 'Secret of Anna.' });
      replies.on('[boris]', { text: 'Answer to Boris.' });
      vi.setSystemTime('2025-01-10T08:00:00Z');
      const { id } = await tasksOf(anna).create(dailyTask('[anna] Report'));
      await passAt('2025-01-10T09:00:01Z');
      const task = await tasksOf(anna).answered(id, 'Secret of Anna.');
      const chat = chatOfLastRun(task);

      const activity = await harness.app.get(Db).transaction(() =>
        harness.app.get(ActivitiesService).start(annaSession.id, {
          title: 'Watch the incidents',
          goal: 'Tell Anna of new incidents',
          entry: 'Started',
          links: [],
        }),
      );

      const taskPath = `/tracker/tasks/${id}`;

      expect({
        read: answerOf(await boris.raw('get', taskPath)),
        runs: answerOf(await boris.raw('get', `${taskPath}/runs`)),
        change: answerOf(
          await boris.raw('patch', taskPath, { instruction: 'Other' }),
        ),
        delete: answerOf(await boris.raw('delete', taskPath)),
        activity: answerOf(
          await boris.raw('get', `/assistant/activities/${activity.id}`),
        ),
      }).toEqual({
        read: '404 TRACKER_TASK_NOT_FOUND',
        runs: '404 TRACKER_TASK_NOT_FOUND',
        change: '404 TRACKER_TASK_NOT_FOUND',
        delete: '404 TRACKER_TASK_NOT_FOUND',
        activity: '404 ACTIVITY_NOT_FOUND',
      });

      expect(await tasksOf(boris).list()).toEqual([]);

      expect(
        await expectBody(
          boris.raw('get', '/assistant/activities'),
          200,
          ActivityListSchema,
        ),
      ).toEqual({ activities: [] });

      // The chat of Anna is refused in a change and left out of a new task, which answers in a chat of its own.
      const own = await tasksOf(boris).create(
        dailyTask('[boris] Report', { conversationId: chat }),
      );

      expect(
        answerOf(
          await boris.raw('patch', `/tracker/tasks/${own.id}`, {
            conversationId: chat,
          }),
        ),
      ).toBe('400 VALIDATION_FAILED');

      expect(await tasksOf(anna).get(id)).toMatchObject({
        instruction: '[anna] Report',
        nextRunAt: '2025-01-11T09:00:00.000Z',
      });

      await passAt('2025-01-11T09:00:01Z');

      const ran = await tasksOf(boris).answered(own.id, 'Answer to Boris.');
      expect(chatOfLastRun(ran)).not.toBe(chat);

      const annaMessages = await waitFor(
        async () => messagesOf(await anna.history(chat)),
        (messages) => messages.length > 1,
        'the second run of the task of Anna',
      );

      expect(annaMessages).toEqual([
        { text: '[anna] Report', sentBy: id },
        { text: '[anna] Report', sentBy: id },
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  // Red if a run changes something the owner did not allow, stops on a card nobody sees though he did, or if the full
  // access of a run stays with an agent the user writes to later.
  it(
    'a run writes only with full access, and the agent it started asks again once the user writes to it',
    async () => {
      const api = chatApi(harness.app, await user());
      const tasks = tasksOf(api);

      replies.on('[notes]', { text: 'The agent wrote the note.' }, [
        { calls: [noteCall('ORD-7001')] },
        { text: 'I may only read.' },
        {
          calls: [
            {
              tool: START_AGENT_TOOL,
              args: {
                agent: BUILTIN.generalPurpose.name,
                description: 'note writer',
                prompt: 'Write the note of the run',
              },
            },
          ],
        },
      ]);

      harness.model.script({ task: 'Write the note of the run' }, [
        { calls: [noteCall('ORD-7002')] },
        { text: 'Written.' },
      ]);

      harness.model.script({ task: 'Write one more note' }, [
        { calls: [noteCall('ORD-7003')] },
      ]);

      vi.setSystemTime('2025-01-13T08:00:00Z');
      const { id } = await tasks.create(dailyTask('[notes] Note the order'));
      await passAt('2025-01-13T09:00:01Z');
      const chat = chatOfLastRun(await tasks.answered(id, 'I may only read.'));
      const readOnly = await api.history(chat);

      expect(toolResultsOf(readOnly.entries, NOTE_TOOL)).toMatchObject([
        { outcome: 'refused', refusalReason: 'unattended' },
      ]);

      expect(readOnly.decisions).toEqual([]);
      expect(notesWritten('ORD-7001')).toBe(0);

      await expectBody(
        api.raw('patch', `/tracker/tasks/${id}`, {
          access: 'full',
          consent: true,
        }),
        200,
        TrackerTaskViewSchema,
      );

      await passAt('2025-01-14T09:00:01Z');
      await tasks.answered(id, 'The agent wrote the note.');
      const fullAccess = await api.history(chat);
      expect(fullAccess.decisions).toEqual([]);
      expect(notesWritten('ORD-7002')).toBe(1);

      const [writer] = fullAccess.agents;
      if (writer === undefined) throw new Error('The run started no agent');

      await api.sendToAgent(writer.agentId, 'Write one more note');

      const asked = await waitFor(
        () => api.history(chat),
        ({ decisions }) => decisions.length > 0,
        'the card of the note the user asked for',
      );

      expect(asked.decisions).toMatchObject([
        { tool: NOTE_TOOL, args: noteFor('ORD-7003'), status: 'open' },
      ]);

      expect(notesWritten('ORD-7003')).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );
});
