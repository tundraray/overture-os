// The actions of a shipped plugin over HTTP: the presses of its buttons, the reads of its screen and who may change it. Integration over the
// real AppModule and Postgres, workers on, scripted model, run by `pnpm --filter api test:e2e` against a test database.
//
// Proven elsewhere and not repeated here:
// - `packages/db/test/shipped-plugin-visibility.int.e2e-spec.ts`: who sees the parts of a shipped plugin;
// - unit `action-check.spec.ts`: when an action runs, asks the user or is refused;
// - unit `turn-rules.spec.ts`, `deliver.spec.ts`: when a press calls no model and what a stopped press leaves in the history.

import { randomUUID } from 'node:crypto';
import { createLatch } from '@overture-os/agents/testing';
import {
  type ActionCallView,
  ActionCallViewSchema,
  AppFunctionResultSchema,
  ASK_USER_TOOL,
  type ConversationView,
  PluginKeySchema,
} from '@overture-os/contracts';
import { DATABASE_CONNECTION, type DatabaseConnection } from '@overture-os/db';
import {
  insertTestPlugin,
  removeTestPlugin,
  type TestPlugin,
  waitFor,
} from '@overture-os/db/testing';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { auditOf, removeRunRows } from './support/access';
import {
  answerOf,
  type ChatApi,
  chatApi,
  expectBody,
  type Method,
} from './support/api';
import { chatReplies } from './support/chat-replies';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  type ConversationsSetup,
  conversationsSetup,
  getRecord,
  setPluginEnabled,
  startConversation,
} from './support/library';
import { seedSuperAdmin, type Session } from './support/session';

const TEST_TIMEOUT_MS = 120_000;
/** The words of the user the scripted chat answers by. */
const FIRST_MESSAGE = 'The first message of the conversation';
const NEXT_MESSAGE = 'Go on, please';
const FIRST_ANSWER = 'Hello.';
const NEXT_ANSWER = 'Going on.';

describe('the actions of a shipped plugin', () => {
  let harness: TestApp;
  let admin: Session;
  let setup: ConversationsSetup | undefined;
  let replies: ReturnType<typeof chatReplies>;
  let database: DatabaseConnection['db'];
  /** A new plugin for each test, so its store starts empty. */
  let plugin: TestPlugin;
  const users: string[] = [];

  beforeAll(async () => {
    harness = await createTestApp({ workers: true });
    harness.model.completeText({ text: 'Conversation title' });
    replies = chatReplies(harness.model);
    replies.on(FIRST_MESSAGE, { text: FIRST_ANSWER });
    replies.on(NEXT_MESSAGE, { text: NEXT_ANSWER });
    database = harness.app.get<DatabaseConnection>(DATABASE_CONNECTION).db;
    admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);
    setup = await conversationsSetup(harness.app, admin);
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (harness === undefined) return;
    try {
      try {
        await setup?.restore();
      } finally {
        await removeRunRows(harness.pool, {
          models: setup === undefined ? [] : [setup.model],
          roles: setup === undefined ? [] : [setup.roleId],
          users,
        });
      }
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  beforeEach(async () => {
    plugin = await insertTestPlugin(database);
  });

  afterEach(async () => {
    await removeTestPlugin(database, plugin);
  });

  /** A user who turned the plugin on. */
  async function newUser(): Promise<ChatApi> {
    if (setup === undefined) throw new Error('The suite is not set up');
    const api = await setup.newUser();
    users.push(api.session.id);
    await setPluginEnabled(harness.app, api.session, plugin.pluginId);
    return api;
  }

  /** Waits until the conversation is free and its last entry is the answer `text`. */
  function untilAnswered(
    api: ChatApi,
    threadId: string,
    text: string,
  ): Promise<ConversationView> {
    return waitFor(
      () => api.history(threadId),
      ({ chat, pending, entries }) => {
        const last = entries.at(-1);
        return (
          chat.status === 'idle' &&
          pending.length === 0 &&
          last?.kind === 'model_answer' &&
          last.content.text === text
        );
      },
      `the answer "${text}"`,
    );
  }

  /** A conversation whose first message is answered. */
  async function newConversation(api: ChatApi): Promise<string> {
    const { id } = await startConversation(api);
    await untilAnswered(api, id, FIRST_ANSWER);
    return id;
  }

  const pressBody = (
    callId: string,
    action: string,
    args: Record<string, unknown>,
  ) => ({
    callId,
    plugin: PluginKeySchema.enum.project_folder,
    action,
    args,
  });

  /** Presses «Add note»: 202, the press waits in the queue or for the user. */
  function pressAddNote(
    api: ChatApi,
    threadId: string,
    callId: string,
    text: string,
  ): Promise<ActionCallView> {
    return expectBody(
      api.raw(
        'post',
        `/threads/${threadId}/actions`,
        pressBody(callId, 'add_note', { text }),
      ),
      202,
      ActionCallViewSchema,
    );
  }

  function pressed(
    api: ChatApi,
    threadId: string,
    callId: string,
  ): Promise<ActionCallView> {
    return expectBody(
      api.raw('get', `/threads/${threadId}/actions/${callId}`),
      200,
      ActionCallViewSchema,
    );
  }

  /** Waits for the end of the press; returns the press as the tab reads it. */
  function untilClosed(
    api: ChatApi,
    threadId: string,
    callId: string,
  ): Promise<ActionCallView> {
    return waitFor(
      () => pressed(api, threadId, callId),
      ({ result }) => result !== null,
      `the end of the press ${callId}`,
    );
  }

  /** Allows the pressed action in the conversation on its card, so no later press of it asks. */
  async function allowInConversation(
    api: ChatApi,
    threadId: string,
    callId: string,
  ): Promise<void> {
    const { decisions } = await waitFor(
      () => api.history(threadId),
      (view) => view.decisions.some((card) => card.callId === callId),
      `the card of the press ${callId}`,
    );
    const card = decisions.find((decision) => decision.callId === callId);
    if (card === undefined) throw new Error(`No card of the press ${callId}`);
    expect(
      await api.decide(card.decisionId, {
        approve: true,
        allowInConversation: true,
      }),
    ).toEqual({ outcome: 'resolved' });
  }

  /** What the feed holds of the press, in order. */
  function rowsOf({ entries }: ConversationView, callId: string): string[] {
    return entries.flatMap((entry) => {
      if (entry.kind === 'action_call' && entry.content.call.callId === callId)
        return ['action_call'];
      if (entry.kind === 'tool_result' && entry.content.callId === callId)
        return [`tool_result ${entry.content.outcome}`];
      return [];
    });
  }

  /** The texts of the notes in the plugin's store, oldest first. */
  async function storedNotes(): Promise<string[]> {
    const { rows } = await harness.pool.query<{ text: string }>(
      `SELECT data->>'text' AS text FROM app.app_records WHERE app_id = $1 ORDER BY created_at, id`,
      [plugin.appId],
    );
    return rows.map(({ text }) => text);
  }

  // Catches: a request the client repeats after a lost answer that runs the action a second time or leaves a second row in the feed, for a
  //   changing press repeated in the queue, under its card and after its end, and for a finished reading one; a conversation of another
  //   user that takes a press, shows one, or answers otherwise than a missing one.
  it(
    'a repeated press runs its action once and leaves one row, and the conversation of another user answers 404',
    async () => {
      const owner = await newUser();
      const stranger = await newUser();
      const threadId = await newConversation(owner);

      // A changing press
      const addId = randomUUID();
      await Promise.all([
        pressAddNote(owner, threadId, addId, 'Milk'),
        pressAddNote(owner, threadId, addId, 'Milk'),
      ]);
      await waitFor(
        () => owner.history(threadId),
        (view) => view.decisions.some((card) => card.callId === addId),
        'the card of the press',
      );
      await pressAddNote(owner, threadId, addId, 'Milk');
      await allowInConversation(owner, threadId, addId);
      const added = await untilClosed(owner, threadId, addId);
      expect(added.result?.content.outcome).toBe('success');
      expect(
        await expectBody(
          owner.raw(
            'post',
            `/threads/${threadId}/actions`,
            pressBody(addId, 'add_note', { text: 'Milk' }),
          ),
          200,
          ActionCallViewSchema,
        ),
      ).toEqual(added);

      // A reading press
      const listId = randomUUID();
      const pressList = () =>
        expectBody(
          owner.raw(
            'post',
            `/threads/${threadId}/actions`,
            pressBody(listId, 'list_notes', {}),
          ),
          200,
          ActionCallViewSchema,
        );
      const listed = await pressList();
      expect(listed.result?.content.outcome).toBe('success');
      expect(await pressList()).toEqual(listed);

      // Another user who turned the plugin on: the owner's conversation and a missing one
      const requests: [Method, string, object?][] = [
        ['post', '', pressBody(randomUUID(), 'list_notes', {})],
        ['post', '', pressBody(randomUUID(), 'add_note', { text: 'Foreign' })],
        ['get', `/${addId}`],
      ];
      for (const id of [threadId, randomUUID()])
        for (const [method, path, body] of requests)
          expect(
            answerOf(
              await stranger.raw(method, `/threads/${id}/actions${path}`, body),
            ),
          ).toBe('404 THREAD_NOT_FOUND');

      // An answered message proves that nothing is left in the queue
      await owner.send(threadId, NEXT_MESSAGE);
      const view = await untilAnswered(owner, threadId, NEXT_ANSWER);
      expect(rowsOf(view, addId)).toEqual([
        'action_call',
        'tool_result success',
      ]);
      expect(rowsOf(view, listId)).toEqual([
        'action_call',
        'tool_result success',
      ]);
      expect(
        view.entries.filter(({ kind }) => kind === 'action_call'),
      ).toHaveLength(2);
      expect(await storedNotes()).toEqual(['Milk']);
      const runs = await auditOf(harness.pool, {
        kind: 'plugin_action_call',
        objectType: 'tool',
        actors: [owner.session.id, stranger.session.id],
      });
      expect(runs.map(({ objectId }) => objectId)).toEqual([
        'plugin:project_folder/add_note',
        'plugin:project_folder/list_notes',
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a press that waited in the queue when the user stopped the conversation and runs after his next message. The action is allowed
  //   in the conversation beforehand, so nothing but the stop keeps it from running. The two rows leave the queue by different ways: the
  //   interrupted turn takes the press, the stop of a conversation that waits on a card drains it.
  it.each([
    { waits: 'while the model answers', byCard: false },
    { waits: 'while a card is open', byCard: true },
  ])(
    'a press stopped in the queue $waits does not run after the next message',
    async ({ byCard }) => {
      const api = await newUser();
      const threadId = await newConversation(api);
      const allowedId = randomUUID();
      await pressAddNote(api, threadId, allowedId, 'Before the stop');
      await allowInConversation(api, threadId, allowedId);
      await untilClosed(api, threadId, allowedId);

      const busyMessage = `Keep the turn busy ${randomUUID()}`;
      const held = createLatch();
      const question = {
        tool: ASK_USER_TOOL,
        args: {
          steps: [
            {
              kind: 'choice',
              id: 'period',
              header: 'Period',
              question: 'Which period?',
              options: [
                { label: 'Week', description: 'The last week' },
                { label: 'Month', description: 'The last month' },
              ],
            },
          ],
        },
      };
      replies.on(
        busyMessage,
        byCard
          ? { calls: [question] }
          : { text: 'Never finished', latch: held },
      );
      try {
        await api.send(threadId, busyMessage);
        await (byCard
          ? waitFor(
              () => api.history(threadId),
              (view) => view.decisions.some(({ status }) => status === 'open'),
              'the open card of the question',
            )
          : held.reached());
        const stoppedId = randomUUID();
        expect(await pressAddNote(api, threadId, stoppedId, 'Stopped')).toEqual(
          { call: null, result: null },
        );

        expect(await api.interrupt(threadId)).toEqual({
          outcome: 'interrupted',
        });
        const stopped = await untilClosed(api, threadId, stoppedId);
        expect(stopped.result?.content.outcome).toBe('interrupted');

        await api.send(threadId, NEXT_MESSAGE);
        const view = await untilAnswered(api, threadId, NEXT_ANSWER);
        expect(rowsOf(view, stoppedId)).toEqual([
          'action_call',
          'tool_result interrupted',
        ]);
        expect(await storedNotes()).toEqual(['Before the stop']);
      } finally {
        held.open();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: an administrator who edits, releases, rolls back, shares, copies, restores or deletes a shipped plugin or a record of it, on
  //   the library's routes or the panel's; any read of the records that gives out the code of the plugin's functions.
  it(
    'an administrator changes nothing of a shipped plugin, and no read gives the code of its functions',
    async () => {
      const user = await newUser();
      const adminApi = chatApi(harness.app, admin);
      await setPluginEnabled(harness.app, admin, plugin.pluginId);
      const { pluginId, appId, skillId } = plugin;
      const records = async () => [
        await getRecord(harness.app, admin, pluginId),
        await getRecord(harness.app, admin, appId),
        await getRecord(harness.app, admin, skillId),
      ];
      const before = await records();

      const text = { name: 'Forged', description: 'Forged', version: 1 };
      const skillEdit = {
        ...text,
        kind: 'skill',
        offerInChat: true,
        content: { text: 'Forged', parts: [], scripts: [] },
      };
      const appEdit = {
        ...text,
        kind: 'app',
        content: { program: 'root = App("Forged", [])', functions: [] },
      };
      const release = { ...text, kind: 'plugin', content: { servers: [] } };
      const audience = { everyone: true, roleIds: [], userIds: [] };
      const changes: [Method, string, object?][] = [
        ['put', `/library/${pluginId}`, release],
        ['put', `/library/${appId}`, appEdit],
        ['put', `/library/${skillId}`, skillEdit],
        ['post', `/library/${pluginId}/rollback`, { version: 1 }],
        ['put', `/library/${pluginId}/audience`, audience],
        ['post', `/library/${skillId}/copy`, { language: 'en' }],
        ['post', `/library/${skillId}/restore`],
        ['delete', `/library/${pluginId}`],
        ['delete', `/library/${appId}`],
        ['delete', `/library/${skillId}`],
        ['put', `/admin/library/${skillId}`, skillEdit],
        ['delete', `/admin/library/${pluginId}`],
        ['delete', `/admin/library/${appId}`],
      ];
      const answers: string[] = [];
      for (const [method, path, body] of changes)
        answers.push(
          `${method} ${path}: ${answerOf(await adminApi.raw(method, path, body))}`,
        );
      expect(answers).toEqual(
        changes.map(
          ([method, path]) => `${method} ${path}: 403 RECORD_READ_ONLY`,
        ),
      );
      expect(await records()).toEqual(before);

      const reads: [ChatApi, string][] = [
        [user, '/library'],
        [user, `/library/${appId}`],
        [user, `/library/${pluginId}`],
        [user, '/plugin-actions'],
        [adminApi, `/library/${appId}`],
        [adminApi, `/library/${pluginId}`],
        [adminApi, '/admin/library/system'],
        [adminApi, `/admin/library/${appId}`],
        [adminApi, `/admin/library/${pluginId}`],
      ];
      for (const [api, path] of reads) {
        const { status, text: body } = await api.raw('get', path);
        // Every function of the plugin's app calls the store through `callTool`.
        expect({ path, status, code: body.includes('callTool') }).toEqual({
          path,
          status: 200,
          code: false,
        });
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: the function of an action declared as reading that creates, changes or deletes data, whether a button runs it or the plugin's
  //   screen, in a conversation or in the tab of a new chat.
  it(
    'the function of a reading action writes nothing, called by a button or by the screen',
    async () => {
      const api = await newUser();
      const threadId = await newConversation(api);
      await harness.pool.query(
        `INSERT INTO app.app_records (app_id, collection, data) VALUES ($1, 'notes', '{"text": "Kept"}')`,
        [plugin.appId],
      );
      // `list_notes` is the first function of the app; it now tries every write and returns how each ended.
      const writing = await harness.pool.query(
        `UPDATE app.agent_versions SET content = jsonb_set(content, '{functions,0,code}', to_jsonb($2::text)) WHERE agent_id = $1`,
        [
          plugin.appId,
          `const [{ id }] = await callTool('store_list', { collection: 'notes' });
           const writes = [
             ['store_create', { collection: 'notes', data: { text: 'Forged' } }],
             ['store_update', { collection: 'notes', id, data: { text: 'Forged' } }],
             ['store_delete', { collection: 'notes', id }],
           ];
           const outcomes = [];
           for (const [name, args] of writes) {
             try {
               await callTool(name, args);
               outcomes.push('written');
             } catch (error) {
               outcomes.push(error.outcome);
             }
           }
           return outcomes;`,
        ],
      );
      expect(writing.rowCount).toBe(1);
      const rejected = ['not_allowed', 'not_allowed', 'not_allowed'];

      const byButton = await expectBody(
        api.raw(
          'post',
          `/threads/${threadId}/actions`,
          pressBody(randomUUID(), 'list_notes', {}),
        ),
        200,
        ActionCallViewSchema,
      );
      expect(byButton).toMatchObject({ value: rejected });
      for (const body of [{ args: {}, threadId }, { args: {} }])
        expect(
          await expectBody(
            api.raw('post', `/apps/${plugin.appId}/code/list_notes`, body),
            200,
            AppFunctionResultSchema,
          ),
        ).toEqual({ value: rejected });

      expect(await storedNotes()).toEqual(['Kept']);
    },
    TEST_TIMEOUT_MS,
  );
});
