// The actions of a shipped plugin over HTTP: the presses of its buttons, the reads of its screen and who may change it. Integration over the
// real AppModule and Postgres, workers on, scripted model, run by `pnpm --filter api test:e2e` against a test database.
//
// Proven elsewhere and not repeated here:
// - `packages/db/test/shipped-plugin-visibility.int.e2e-spec.ts`: who sees the parts of a shipped plugin;
// - unit `action-check.spec.ts`: when an action runs or is refused.

import { randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import { createLatch } from '@overture-os/agents/testing';
import {
  AppFunctionResultSchema,
  PluginKeySchema,
} from '@overture-os/contracts';
import { DATABASE_CONNECTION, type DatabaseConnection } from '@overture-os/db';
import {
  insertTestPlugin,
  removeTestPlugin,
  type TestPlugin,
} from '@overture-os/db/testing';

import { auditOf, removeRunRows } from './support/access';
import {
  answerOf,
  chatApi,
  expectBody,
  untilAnswered,
  type ChatApi,
  type Method,
} from './support/api';
import { chatReplies } from './support/chat-replies';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  conversationsSetup,
  getRecord,
  setPluginEnabled,
  startConversation,
  type ConversationsSetup,
} from './support/library';
import { seedSuperAdmin, type Session } from './support/session';

const TEST_TIMEOUT_MS = 120_000;
/** The words of the user the scripted chat answers by. */
const FIRST_MESSAGE = 'The first message of the conversation';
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

  /** A conversation whose first message is answered. */
  async function newConversation(api: ChatApi): Promise<string> {
    const { id } = await startConversation(api);
    await untilAnswered(api, id, FIRST_ANSWER);
    return id;
  }

  /** Presses the button of the action; the answer comes when it has ended. */
  const press = (
    api: ChatApi,
    threadId: string,
    action: string,
    args: Record<string, unknown>,
  ) =>
    api.raw('post', `/threads/${threadId}/actions`, {
      plugin: PluginKeySchema.enum.project_folder,
      action,
      args,
    });

  /** The texts of the notes in the plugin's store, oldest first. */
  async function storedNotes(): Promise<string[]> {
    const { rows } = await harness.pool.query<{ text: string }>(
      `SELECT data->>'text' AS text FROM app.app_records WHERE app_id = $1 ORDER BY created_at, id`,
      [plugin.appId],
    );

    return rows.map(({ text }) => text);
  }

  // Catches: a press that waits behind the running turn or for a card, leaves a row in the chat or no audit record; a conversation of
  //   another user that takes a press or answers otherwise than a missing one.
  it(
    'a press runs at once beside a running turn and leaves the chat as it was',
    async () => {
      const owner = await newUser();
      const stranger = await newUser();
      const threadId = await newConversation(owner);
      const busyMessage = `Keep the turn busy ${randomUUID()}`;
      const held = createLatch();
      replies.on(busyMessage, { text: NEXT_ANSWER, latch: held });

      try {
        await owner.send(threadId, busyMessage);
        await held.reached();
        const before = await owner.history(threadId);

        await expectBody(
          press(owner, threadId, 'add_note', { text: 'Milk' }),
          200,
          AppFunctionResultSchema,
        );

        expect(await storedNotes()).toEqual(['Milk']);
        const after = await owner.history(threadId);
        expect(after.entries).toEqual(before.entries);
        expect([after.pending, after.decisions]).toEqual([[], []]);
      } finally {
        held.open();
      }

      await untilAnswered(owner, threadId, NEXT_ANSWER);

      for (const id of [threadId, randomUUID()]) {
        expect(
          answerOf(await press(stranger, id, 'add_note', { text: 'Foreign' })),
        ).toBe('404 THREAD_NOT_FOUND');
      }

      expect(await storedNotes()).toEqual(['Milk']);

      const runs = await auditOf(harness.pool, {
        kind: 'plugin_action_call',
        objectType: 'tool',
        actors: [owner.session.id, stranger.session.id],
      });

      expect(runs.map(({ objectId }) => objectId)).toEqual([
        'plugin:project_folder/add_note',
      ]);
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

      for (const [method, path, body] of changes) {
        answers.push(
          `${method} ${path}: ${answerOf(await adminApi.raw(method, path, body))}`,
        );
      }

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
        press(api, threadId, 'list_notes', {}),
        200,
        AppFunctionResultSchema,
      );

      expect(byButton).toEqual({ value: rejected });

      for (const body of [{ args: {}, threadId }, { args: {} }]) {
        expect(
          await expectBody(
            api.raw('post', `/apps/${plugin.appId}/code/list_notes`, body),
            200,
            AppFunctionResultSchema,
          ),
        ).toEqual({ value: rejected });
      }

      expect(await storedNotes()).toEqual(['Kept']);
    },
    TEST_TIMEOUT_MS,
  );
});
