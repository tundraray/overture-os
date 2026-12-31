import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ScriptedReply } from '@overture-os/agents/testing';
import {
  pinnedRecordIds,
  RecordDetailSchema,
  type ConversationView,
  type RecordDetail,
  type UpdateRecordBody,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import {
  allowRole,
  grantTo,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
  type RunRole,
} from './support/access';
import { chatApi, expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  auditOfRecord,
  BUILTIN,
  createRecord,
  deepAgentBody,
  getRecord,
  listLibrary,
  pointBuiltinsAt,
  putRecord,
  recordName,
  setRoleRights,
  shareThroughPlugin,
} from './support/library';
import { BACKOFFICE_SERVER, LOGS_SERVER } from './support/mcp-servers';
import {
  createArgs,
  editArgs,
  pendingCardOf,
  recordCardsOf,
  recordToolCall,
  toolResultsOf,
} from './support/record-tools';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  type Session,
} from './support/session';

/** Bound of one row: a row runs a few chat turns of the scripted model. */
const TEST_TIMEOUT_MS = 180_000;

/** The platform's default chat model while the file runs and the model of the built-in records: the chat runs on it. */
const MODEL = runModel('haiku-records');
/** The title every first message gets. */
const TITLE = 'Records from the chat';
/** The chat's answer after its record calls. */
const DONE = 'Done.';

/** The one text of a missing record and of one the user does not see (record-tools.ts). */
const UNAVAILABLE =
  'recordId: there is no record with this id among the records you see';

let harness: TestApp;
let admin: Session;
let restoreModels: (() => Promise<void>) | undefined;
let restoreBuiltins: (() => Promise<void>) | undefined;
/** The role that gives the administrator the chat's model. */
let adminRole: RunRole;

const made = {
  users: [] as string[],
  roles: [] as string[],
};

// ---------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------

/** A role of the run allowed the chat's model, remembered for the cleanup. */
async function newRole(name: string): Promise<RunRole> {
  const role = await allowRole(harness.app, admin, {
    name,
    models: [MODEL],
    servers: [],
  });

  made.roles.push(role.id);
  return role;
}

/** A user of the run put into `roles`, remembered for the cleanup. */
async function newUser(roles: readonly RunRole[]): Promise<Session> {
  const session = await createUser(harness.app, admin);
  made.users.push(session.id);
  for (const role of roles) await role.add(session);
  return session;
}

/** `GET /api/admin/library/:id`. */
function panelRecord(id: string): Promise<RecordDetail> {
  return expectBody(
    apiRequest(harness.app, admin, 'get', `/admin/library/${id}`),
    200,
    RecordDetailSchema,
  );
}

/** The update body of a deep agent at its version, with the prompt given. */
function deepAgentUpdate(
  record: RecordDetail,
  change: { readonly prompt: string },
): UpdateRecordBody {
  if (record.kind !== 'deep_agent') {
    throw new Error(`${record.name} is not a deep agent`);
  }

  return {
    kind: 'deep_agent',
    name: record.name,
    description: record.description,
    version: record.version,
    content: {
      ...record.content,
      prompt: change.prompt,
      skills: pinnedRecordIds(record.content.skills),
    },
  };
}

/**
 * A new conversation of `session` whose chat answers with `replies`, then {@link DONE}. The script is keyed by the first
 * message, so a later message of the same conversation takes the next reply.
 */
async function chat(
  session: Session,
  replies: readonly ScriptedReply[],
): Promise<string> {
  const task = `Records from the chat ${randomUUID()}`;
  harness.model.script({ task }, replies, { thereafter: { text: DONE } });
  const api = chatApi(harness.app, session);
  const { id } = await api.createThread();
  await api.send(id, task);
  return id;
}

/** Waits until the chat is free, nothing waits in its queue and its last answer is `text`. */
function untilAnswered(
  session: Session,
  threadId: string,
  text = DONE,
): Promise<ConversationView> {
  return waitFor(
    () => chatApi(harness.app, session).history(threadId),
    (view) => {
      const answers = view.entries.filter(
        (entry) => entry.kind === 'model_answer',
      );

      const last = answers.at(-1);
      return (
        view.chat.status === 'idle' &&
        view.pending.length === 0 &&
        last?.kind === 'model_answer' &&
        last.content.text === text
      );
    },
    `the chat's answer "${text}"`,
  );
}

/** Waits for the open `library.record` request of the conversation. */
async function untilCard(session: Session, threadId: string) {
  const view = await waitFor(
    () => chatApi(harness.app, session).history(threadId),
    (current) => pendingCardOf(current) !== undefined,
    'a library.record card',
  );

  const pending = pendingCardOf(view);
  if (pending === undefined) throw new Error('no library.record card');

  return pending;
}

/** What a chat refusal must leave as it was: the version and the content. */
function stateOf(record: RecordDetail): unknown {
  return {
    version: record.version,
    name: record.name,
    content: record.content,
  };
}

describe('record tools: the chat is a second door into the library and opens it only as far as the user could', () => {
  beforeAll(async () => {
    harness = await createTestApp({
      workers: true,
      mcpServers: ['logs', 'backoffice'],
    });

    harness.model.completeText({ text: TITLE });

    admin = await seedSuperAdmin(
      harness.app,
      `e2e-records-admin-${randomUUID()}`,
    );

    made.users.push(admin.id);

    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: MODEL, ...HAIKU_TEST_PRICES },
    });

    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, MODEL);
    adminRole = await newRole('records-admin');
    await adminRole.add(admin);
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

  it(
    '"rights": the chat refuses before any card a plugin record (read_only), a built-in record to a user (admin_only) and its delete to the administrator (builtin); nothing changes',
    async () => {
      // Given: A leads plugins and gives B his plugin with the deep agent R; B and A turned it on (only a turned-on plugin's
      //   record is in A's own list, so his chat sees it: one not turned on answers as a missing record)
      const role = await newRole('records-int1a');
      const leads = await newRole('records-int1a-lead');

      await setRoleRights(harness.app, admin, leads.id, {
        managePlugins: true,
      });

      const a = await newUser([role, leads]);
      const b = await newUser([role]);

      const personal = await createRecord(
        harness.app,
        a,
        deepAgentBody(recordName('INT-1 A R'), MODEL),
      );

      const {
        records: [inPlugin],
      } = await shareThroughPlugin(harness.app, a, [personal.id], {
        userIds: [b.id],
        enabledBy: [b, a],
      });

      if (inPlugin === undefined) throw new Error('no plugin record');

      const builtin = await panelRecord(BUILTIN.deepAgent.id);

      const readAll = async () => [
        await getRecord(harness.app, a, inPlugin.id),
        await panelRecord(builtin.id),
      ];

      const before = await readAll();

      const auditBefore = await Promise.all(
        before.map((record) => auditOfRecord(harness.pool, record.id)),
      );

      const edit = (record: RecordDetail) =>
        recordToolCall(
          'edit_record',
          editArgs(record, { prompt: 'A foreign instruction' }),
        );

      const remove = (record: RecordDetail) =>
        recordToolCall('delete_record', { recordId: record.id });

      // When: B's and A's chats edit and delete the plugin record, B's chat the built-in one, and the administrator's chat deletes the built-in one
      const attempts: readonly (readonly [
        Session,
        ReturnType<typeof recordToolCall>[],
        readonly string[],
      ])[] = [
        [b, [edit(inPlugin), remove(inPlugin)], ['read_only', 'read_only']],
        [a, [edit(inPlugin), remove(inPlugin)], ['read_only', 'read_only']],
        [b, [edit(builtin), remove(builtin)], ['admin_only', 'admin_only']],
        [admin, [remove(builtin)], ['builtin']],
      ];

      for (const [session, calls, reasons] of attempts) {
        const thread = await chat(session, [{ calls }]);
        const view = await untilAnswered(session, thread);

        // Then: every call refused with its reason and a text naming the record, and no card was asked
        expect(
          calls.map(({ tool }) => {
            const [result] = toolResultsOf(view.entries, tool);
            return [
              result?.outcome,
              result?.refusalReason,
              result?.text?.startsWith('recordId: '),
            ];
          }),
        ).toEqual(reasons.map((reason) => ['refused', reason, true]));

        expect(recordCardsOf(view)).toEqual([]);
      }

      // Then: every record as before - version, content - and no audit event after the start
      const after = await readAll();
      expect(after.map(stateOf)).toEqual(before.map(stateOf));

      const auditAfter = await Promise.all(
        after.map((record) => auditOfRecord(harness.pool, record.id)),
      );

      expect(auditAfter.map((events) => events.length)).toEqual(
        auditBefore.map((events) => events.length),
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '"no leak": a private record of another user answers as a missing one to read and edit, and list_records holds only what the user sees',
    async () => {
      // Given: B's private record; B's plugin with R3 given to A and turned on, and a second plugin given to A but not turned on; A's own record
      const role = await newRole('records-int1b');
      const leads = await newRole('records-int1b-lead');

      await setRoleRights(harness.app, admin, leads.id, {
        managePlugins: true,
      });

      const a = await newUser([role]);
      const b = await newUser([role, leads]);

      const privateRecord = await createRecord(
        harness.app,
        b,
        deepAgentBody(recordName('INT-1 B private'), MODEL),
      );

      const opened = await createRecord(
        harness.app,
        b,
        deepAgentBody(recordName('INT-1 B opened'), MODEL),
      );

      const shared = await shareThroughPlugin(harness.app, b, [opened.id], {
        userIds: [a.id],
        enabledBy: [a],
      });

      const notEnabled = await shareThroughPlugin(
        harness.app,
        b,
        [
          (
            await createRecord(
              harness.app,
              b,
              deepAgentBody(recordName('INT-1 B off'), MODEL),
            )
          ).id,
        ],
        { userIds: [a.id], enabledBy: [] },
      );

      const own = await createRecord(
        harness.app,
        a,
        deepAgentBody(recordName('INT-1 B own'), MODEL),
      );

      const [pluginRecord] = shared.records;
      const [offRecord] = notEnabled.records;
      if (pluginRecord === undefined || offRecord === undefined) {
        throw new Error('no plugin record');
      }

      // When: A's chat reads the private record and a random id, edits the private record and lists the records
      const aThread = await chat(a, [
        {
          calls: [
            recordToolCall('read_record', { recordId: privateRecord.id }),
            recordToolCall('read_record', { recordId: randomUUID() }),
            recordToolCall('edit_record', editArgs(privateRecord)),
            recordToolCall('list_records'),
          ],
        },
      ]);

      const aView = await untilAnswered(a, aThread);

      // Then: the private record answers exactly as a missing one, to the read and to the edit
      expect(
        [
          ...toolResultsOf(aView.entries, 'read_record'),
          ...toolResultsOf(aView.entries, 'edit_record'),
        ].map((result) => [result.refusalReason, result.text]),
      ).toEqual([
        ['record_unavailable', UNAVAILABLE],
        ['record_unavailable', UNAVAILABLE],
        ['record_unavailable', UNAVAILABLE],
      ]);

      expect(recordCardsOf(aView)).toEqual([]);

      // Then: the list holds A's own, the turned-on plugin's record under `<plugin>:<name>` and `deep-research`; not the private
      //   record, not the record of the plugin A did not turn on, no plugin itself, not B's personal original
      const [list] = toolResultsOf(aView.entries, 'list_records');
      expect(list?.outcome).toBe('success');
      const text = list?.text ?? '';

      expect(text).toContain(
        `- ${own.id} | deep_agent | ${own.name} | yours | not shared |`,
      );

      expect(text).toContain(
        `- ${pluginRecord.id} | deep_agent | ${shared.plugin.name}:${pluginRecord.name} | plugin |`,
      );

      expect(text).toContain(`- ${BUILTIN.deepResearch.id} | deep_agent |`);

      for (const hidden of [
        privateRecord.id,
        opened.id,
        offRecord.id,
        shared.plugin.id,
        notEnabled.plugin.id,
      ]) {
        expect(text).not.toContain(hidden);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '"servers": list_records names the server the user may use with only the tools he has a right to, and reads the rights at each call',
    async () => {
      // Given: A's role may call only `search_logs` of the logs server and has no grant on the back office
      const roleC = await newRole('records-int1c');

      await grantTo(
        harness.app,
        admin,
        { roleId: roleC.id },
        {
          effect: 'allow',
          target: { kind: 'tool', server: LOGS_SERVER, tool: 'search_logs' },
        },
      );

      const a = await newUser([roleC]);
      const second = 'Second list';

      const thread = await chat(a, [
        { calls: [recordToolCall('list_records')] },
        { text: DONE },
        { calls: [recordToolCall('list_records')] },
        { text: second },
      ]);

      // When: A's chat lists the records; Then: the logs server with `search_logs` only, no back office
      const first = await untilAnswered(a, thread);
      const [firstList] = toolResultsOf(first.entries, 'list_records');
      const firstText = firstList?.text ?? '';
      expect(firstText).toContain(`- ${LOGS_SERVER}: search_logs`);
      expect(firstText).not.toContain('get_trace');
      expect(firstText).not.toContain('aggregate_logs');
      expect(firstText).not.toContain(BACKOFFICE_SERVER);

      // When: A gets `get_trace` too and writes again; Then: the next list names both tools
      await grantTo(
        harness.app,
        admin,
        { userId: a.id },
        {
          effect: 'allow',
          target: { kind: 'tool', server: LOGS_SERVER, tool: 'get_trace' },
        },
      );

      await chatApi(harness.app, a).send(thread, 'Show the list again');
      const again = await untilAnswered(a, thread, second);
      const secondList = toolResultsOf(again.entries, 'list_records')[1];

      const serverLine =
        (secondList?.text ?? '')
          .split('\n')
          .find((line) => line.startsWith(`- ${LOGS_SERVER}: `)) ?? '';

      expect(serverLine.split(': ')[1]?.split(', ').sort()).toEqual([
        'get_trace',
        'search_logs',
      ]);

      expect(secondList?.text).not.toContain(BACKOFFICE_SERVER);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '"rule wiring": create_record with a server the user may not use is refused server_not_allowed with the path and the server, before any card',
    async () => {
      // Given: A without any right on the back office
      const roleD = await newRole('records-int1d');
      const a = await newUser([roleD]);

      const body = deepAgentBody(recordName('INT-1 D'), MODEL, [
        {},
        { servers: [BACKOFFICE_SERVER] },
      ]);

      // When: A's chat creates a deep agent whose second subagent holds the back office
      const thread = await chat(a, [
        { calls: [recordToolCall('create_record', createArgs(body))] },
      ]);

      const view = await untilAnswered(a, thread);

      // Then: `server_not_allowed` naming `subagents.1.servers` and the server, no card, no record
      const [result] = toolResultsOf(view.entries, 'create_record');
      expect(result?.refusalReason).toBe('server_not_allowed');
      expect(result?.text).toContain('subagents.1.servers');
      expect(result?.text).toContain(BACKOFFICE_SERVER);
      expect(recordCardsOf(view)).toEqual([]);

      expect(
        (await listLibrary(harness.app, a)).map((record) => record.name),
      ).not.toContain(body.name);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '"reject": a rejected card saves nothing, the next approved card saves exactly one record with the id that card carried and the flag off',
    async () => {
      const role = await newRole('records-int2a');
      const a = await newUser([role]);
      const api = chatApi(harness.app, a);

      const rejectedBody = deepAgentBody(
        recordName('INT-2 A rejected'),
        MODEL,
        [{}, {}],
      );

      const approvedBody = deepAgentBody(
        recordName('INT-2 A approved'),
        MODEL,
        [{}, {}],
      );

      const thread = await chat(a, [
        { calls: [recordToolCall('create_record', createArgs(rejectedBody))] },
        { calls: [recordToolCall('create_record', createArgs(approvedBody))] },
      ]);

      // When: the first card waits; Then: nothing is saved, and the card is a create with a chosen id
      const first = await untilCard(a, thread);

      expect(first.card).toMatchObject({
        action: 'create',
        kind: 'deep_agent',
        previous: null,
      });

      expect(
        (await listLibrary(harness.app, a)).map((record) => record.name),
      ).not.toContain(rejectedBody.name);

      // When: A rejects it; Then: no record, no audit event, the call reads `rejected`
      expect(
        await api.decide(first.decision.decisionId, { approve: false }),
      ).toEqual({ outcome: 'resolved' });

      const second = await waitFor(
        () => api.history(thread),
        (view) => pendingCardOf(view) !== undefined,
        'the second card',
      );

      expect(
        toolResultsOf(second.entries, 'create_record').map(
          (result) => result.outcome,
        ),
      ).toEqual(['rejected']);

      await expectError(api.raw('get', `/library/${first.card.recordId}`), 404);

      expect(await auditOfRecord(harness.pool, first.card.recordId)).toEqual(
        [],
      );

      // When: the chat calls again and A approves the second card
      const pending = pendingCardOf(second);
      if (pending === undefined) throw new Error('no second card');

      expect(
        await api.decide(pending.decision.decisionId, { approve: true }),
      ).toEqual({ outcome: 'resolved' });

      await untilAnswered(a, thread);

      // Then: exactly one record, the second card's id, version 1, A's, the flag off; the first card's id does not exist
      const names = (await listLibrary(harness.app, a)).map(
        (record) => record.name,
      );

      expect(
        names.filter(
          (name) => name === approvedBody.name || name === rejectedBody.name,
        ),
      ).toEqual([approvedBody.name]);

      const saved = await getRecord(harness.app, a, pending.card.recordId);

      expect(saved).toMatchObject({
        kind: 'deep_agent',
        version: 1,
        mine: true,
        author: { id: a.id },
      });

      expect(saved.kind === 'deep_agent' && saved.content.selfLearning).toBe(
        false,
      );

      await expectError(api.raw('get', `/library/${first.card.recordId}`), 404);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    '"stale version": a card made stale by an edit through the library is refused version_conflict, and the library\'s edit stays',
    async () => {
      // Given: A's own deep agent R in version 3
      const role = await newRole('records-int2c');
      const a = await newUser([role]);

      const created = await createRecord(
        harness.app,
        a,
        deepAgentBody(recordName('INT-2 C'), MODEL),
      );

      const v2 = await putRecord(
        harness.app,
        a,
        created.id,
        deepAgentUpdate(created, { prompt: 'Version 2' }),
      );

      const v3 = await putRecord(
        harness.app,
        a,
        created.id,
        deepAgentUpdate(v2, { prompt: 'Version 3' }),
      );

      expect(v3.version).toBe(3);

      // When: the chat's edit waits on a card of version 3, A saves another change through the library, then approves the card
      const thread = await chat(a, [
        {
          calls: [
            recordToolCall(
              'edit_record',
              editArgs(v3, { prompt: 'Edit from the chat' }),
            ),
          ],
        },
      ]);

      const pending = await untilCard(a, thread);
      expect(pending.card.previous?.version).toBe(3);

      const v4 = await putRecord(
        harness.app,
        a,
        created.id,
        deepAgentUpdate(v3, { prompt: 'Edit from the library' }),
      );

      expect(
        await chatApi(harness.app, a).decide(pending.decision.decisionId, {
          approve: true,
        }),
      ).toEqual({
        outcome: 'resolved',
      });

      const view = await untilAnswered(a, thread);

      // Then: `version_conflict` with a text, the stored record is the library's version 4, and the card wrote no audit event
      const [result] = toolResultsOf(view.entries, 'edit_record');
      expect(result?.refusalReason).toBe('version_conflict');
      expect(result?.text).toMatch(/^recordId: /);
      const stored = await getRecord(harness.app, a, created.id);
      expect(stateOf(stored)).toEqual(stateOf(v4));

      expect(
        (await auditOfRecord(harness.pool, created.id)).map(
          (event) => event.kind,
        ),
      ).toEqual([
        'library_create',
        'library_update',
        'library_update',
        'library_update',
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});
