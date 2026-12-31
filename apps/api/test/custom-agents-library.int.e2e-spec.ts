import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  CopyResultSchema,
  RECORD_MAX_TURNS_MAX,
  RecordDetailSchema,
  RecordSummarySchema,
  type RecordDetail,
} from '@overture-os/contracts';

import {
  addModel,
  allowRole,
  grantTo,
  HAIKU_TEST_PRICES,
  removeRunRows,
  revokeFrom,
  runModel,
  useRunModels,
  type RunRole,
} from './support/access';
import { expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  agentBody,
  auditOfRecord,
  BUILTIN,
  copyIntoPlugin,
  createPlugin,
  createRecord,
  deepAgentBody,
  getRecord,
  listLibrary,
  pluginName,
  putRecord,
  recordName,
  releasePlugin,
  setRoleRights,
  shareThroughPlugin,
} from './support/library';
import { BACKOFFICE_SERVER, LOGS_SERVER, runName } from './support/mcp-servers';
import {
  apiRequest,
  createUser,
  seedSuperAdmin,
  type Method,
  type Session,
} from './support/session';

/** Bound of one test; the requests settle far sooner. */
const TEST_TIMEOUT_MS = 180_000;

/** The platform's default chat model while the file runs (`useRunModels`): allowed to every role of the file. */
const DEFAULT_MODEL = runModel('haiku');
const SECOND_MODEL = runModel('sonnet');
/** The registered server allowed to no role of the file. */
const TRACKER_SERVER = runName('tracker');

/**
 * A model id that passes the body schema; no route of the walk reaches the model check, because the record is
 * looked up first.
 */
const WALK_MODEL = 'anthropic/library-route-walk';

let harness: TestApp;
let admin: Session;
let restoreModels: (() => Promise<void>) | undefined;

/** What this file created; `afterAll` deletes exactly these rows. */
const createdUserIds = new Set<string>();
const createdRoleIds = new Set<string>();

/** One route with a record number: its method, its path under `/api` and a body that passes its schema. */
interface LibraryRoute {
  readonly method: Method;
  readonly path: string;
  readonly body?: object;
}

/**
 * Every route of the library controllers that takes a record number, with `recordId` in it: the user's
 * (`/api/library/:id...`, the plugin routes among them) and the panel's (`/api/admin/library/:id`). A route added
 * to either controller with a record number belongs here.
 */
function libraryRoutes(recordId: string): {
  readonly user: readonly LibraryRoute[];
  readonly panel: readonly LibraryRoute[];
} {
  const update = {
    ...agentBody('Route walk', { model: WALK_MODEL }),
    version: 1,
  };

  return {
    user: [
      { method: 'get', path: `/library/${recordId}` },
      { method: 'put', path: `/library/${recordId}`, body: update },
      {
        method: 'put',
        path: `/library/${recordId}/audience`,
        body: { everyone: false, roleIds: [], userIds: [] },
      },
      {
        method: 'post',
        path: `/library/${recordId}/rollback`,
        body: { version: 1 },
      },
      { method: 'post', path: `/library/${recordId}/restore` },
      {
        method: 'put',
        path: `/library/${recordId}/enabled`,
        body: { enabled: true },
      },
      {
        method: 'post',
        path: `/library/${recordId}/copy`,
        body: { language: 'en' },
      },
      { method: 'delete', path: `/library/${recordId}` },
    ],
    panel: [
      { method: 'get', path: `/admin/library/${recordId}` },
      { method: 'put', path: `/admin/library/${recordId}`, body: update },
      { method: 'delete', path: `/admin/library/${recordId}` },
    ],
  };
}

/** A new user of the run, signed in and remembered for the cleanup. */
async function newUser(name: string): Promise<Session> {
  const session = await createUser(harness.app, admin, { name });
  createdUserIds.add(session.id);
  return session;
}

/** A role of the run (`allowRole`), remembered for the cleanup. */
async function newRole(
  name: string,
  rights: { models: readonly string[]; servers: readonly string[] },
): Promise<RunRole> {
  const role = await allowRole(harness.app, admin, { name, ...rights });
  createdRoleIds.add(role.id);
  return role;
}

/** A role with the default model and the right to lead plugins. */
async function leadRole(name: string): Promise<RunRole> {
  const role = await newRole(name, { models: [DEFAULT_MODEL], servers: [] });
  await setRoleRights(harness.app, admin, role.id, { managePlugins: true });
  return role;
}

function call(session: Session, route: LibraryRoute): Promise<Response> {
  return apiRequest(harness.app, session, route.method, route.path, route.body);
}

/** Fails unless the response is `status` with `errorCode` (and `reason`, when given); returns the raw body text. */
async function expectRefusal(
  response: Promise<Response> | Response,
  status: number,
  errorCode: string,
  reason?: string,
): Promise<string> {
  const answered = await response;
  const body = await expectError(answered, status);
  expect(body.errorCode).toBe(errorCode);
  if (reason !== undefined) expect(body.reason).toBe(reason);

  return answered.text;
}

/**
 * each route answers the record exactly as it answers a number that does not exist and one that is not
 * a UUID - 404 RECORD_NOT_FOUND with one body, byte for byte.
 */
async function expectAnsweredAsMissing(
  session: Session,
  routes: (recordId: string) => readonly LibraryRoute[],
  recordId: string,
): Promise<void> {
  const onRecord = routes(recordId);
  const onMissing = routes(randomUUID());
  const onNotUuid = routes('not-a-uuid');

  for (const [index, route] of onRecord.entries()) {
    const where = `${route.method.toUpperCase()} ${route.path}`;

    const missing = await expectRefusal(
      call(session, onMissing[index] as LibraryRoute),
      404,
      'RECORD_NOT_FOUND',
    );

    const recordText = await expectRefusal(
      call(session, route),
      404,
      'RECORD_NOT_FOUND',
    );

    const notUuid = await expectRefusal(
      call(session, onNotUuid[index] as LibraryRoute),
      404,
      'RECORD_NOT_FOUND',
    );

    expect(recordText, where).toBe(missing);
    expect(notUuid, where).toBe(missing);
  }
}

const userRoutes = (id: string) => libraryRoutes(id).user;
const panelRoutes = (id: string) => libraryRoutes(id).panel;

/** The ids of the records `session` sees in `GET /api/library`. */
async function visibleIds(session: Session): Promise<string[]> {
  return (await listLibrary(harness.app, session)).map((record) => record.id);
}

/** The `count(*)` of a counting query of the test with its one parameter. */
async function countRows(sql: string, parameter: unknown): Promise<number> {
  const { rows } = await harness.pool.query<{ count: string }>(sql, [
    parameter,
  ]);

  return Number(rows[0]?.count);
}

describe('custom-agents / library - integration (real AppModule + real Postgres, no model)', () => {
  beforeAll(async () => {
    harness = await createTestApp({
      mcpServers: ['logs', 'backoffice', 'tracker'],
    });

    admin = await seedSuperAdmin(
      harness.app,
      `e2e-library-admin-${randomUUID()}`,
    );

    createdUserIds.add(admin.id);

    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });

    await addModel(harness.app, admin, {
      id: SECOND_MODEL,
      ...HAIKU_TEST_PRICES,
    });
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (harness !== undefined) {
      await restoreModels?.();

      await removeRunRows(harness.pool, {
        models: [DEFAULT_MODEL, SECOND_MODEL],
        roles: [...createdRoleIds],
        users: [...createdUserIds],
      });
    }

    await harness?.close();
  }, TEST_TIMEOUT_MS);

  it(
    'an invisible record answers every user and panel route exactly as a missing one, a built-in record is read-only to the user routes, and nobody deletes one',
    async () => {
      const { app } = harness;

      const role = await newRole('library-int1', {
        models: [DEFAULT_MODEL],
        servers: [],
      });

      const anya = await newUser('Anya');
      const boris = await newUser('Boris');
      const vera = await newUser('Vera');
      await role.add(anya);
      await role.add(boris);

      // Row 1
      const personal = await createRecord(
        app,
        anya,
        agentBody(recordName('Anya personal agent'), { model: DEFAULT_MODEL }),
      );

      const stateOf = ({
        version,
        name,
        updatedAt,
        audience,
      }: RecordDetail) => ({ version, name, updatedAt, audience });

      const before = stateOf(await getRecord(app, anya, personal.id));

      for (const actor of [boris, vera, admin]) {
        await expectAnsweredAsMissing(actor, userRoutes, personal.id);
        expect(await visibleIds(actor)).not.toContain(personal.id);
      }

      // Row 2
      await expectAnsweredAsMissing(admin, panelRoutes, personal.id);

      const panelList = await expectBody(
        apiRequest(app, admin, 'get', '/admin/library/system'),
        200,
        z.array(RecordSummarySchema),
      );

      expect(panelList.map((row) => row.id)).not.toContain(personal.id);
      // Nothing of the walk reached the record: no copy, no edit, no audience, no delete.
      expect(stateOf(await getRecord(app, anya, personal.id))).toEqual(before);

      // Row 3
      const builtin = BUILTIN.deepAgent;

      const builtinUpdate = {
        ...deepAgentBody(builtin.name, DEFAULT_MODEL),
        version: 1,
      };

      await expectRefusal(
        apiRequest(app, boris, 'put', `/library/${builtin.id}`, builtinUpdate),
        403,
        'RECORD_READ_ONLY',
      );

      await expectRefusal(
        apiRequest(app, boris, 'delete', `/library/${builtin.id}`),
        403,
        'RECORD_READ_ONLY',
      );

      // The administrator's own value outside the contract's bounds is refused before anything is written.
      await expectRefusal(
        apiRequest(app, admin, 'put', '/admin/library/settings', {
          defaultMaxTurns: RECORD_MAX_TURNS_MAX + 1,
        }),
        400,
        'VALIDATION_FAILED',
      );

      // A system-shaped body through the user route makes a personal record of its sender, the administrator's too, and his plugin
      //   is his as well (a system record is created only by POST /api/admin/library and the administrator's chat).
      for (const actor of [boris, admin]) {
        const systemShapedName = recordName('System-shaped');

        const shaped = await expectBody(
          apiRequest(app, actor, 'post', '/library', {
            ...agentBody(systemShapedName, { model: DEFAULT_MODEL }),
            ownerId: null,
            builtinKey: 'chat',
            everyone: true,
          }),
          201,
          RecordDetailSchema,
        );

        expect(shaped).toMatchObject({
          mine: true,
          builtinKey: null,
          plugin: null,
          author: { id: actor.id },
          audience: { everyone: false, roles: [], users: [] },
        });

        expect(
          await countRows(
            'SELECT count(*) FROM app.agents WHERE owner_id IS NULL AND name = $1',
            systemShapedName,
          ),
        ).toBe(0);
      }

      const adminPlugin = await createPlugin(app, admin, pluginName('admin'));

      expect(
        await countRows(
          'SELECT count(*) FROM app.agents WHERE owner_id IS NULL AND id = $1',
          adminPlugin.id,
        ),
      ).toBe(0);

      // Row 4: the default agents are seen by every enabled user, one without a role too
      const dina = await newUser('Dina');
      const dinaSees = await visibleIds(dina);

      for (const agent of [
        BUILTIN.chat,
        BUILTIN.generalPurpose,
        BUILTIN.deepAgent,
      ]) {
        expect(dinaSees).toContain(agent.id);
      }

      // Row 5
      await expectRefusal(
        apiRequest(app, admin, 'delete', `/library/${BUILTIN.chat.id}`),
        403,
        'RECORD_READ_ONLY',
      );

      expect(
        await countRows(
          'SELECT count(*) FROM app.agents WHERE id = $1 AND deleted_at IS NULL',
          BUILTIN.chat.id,
        ),
      ).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a copy keeps only the servers and models the copier can use and states what was dropped, and a save checks added servers against the real registry but keeps one the author lost',
    async () => {
      const { app } = harness;

      // Alice (the author, a plugin lead) holds both models, Jira (`LOGS_SERVER`, a grant of its own to take away in step 4)
      // and Sentry (`BACKOFFICE_SERVER`); Kirill (the copier) holds only the default model and Sentry.
      const authorRole = await newRole('copy-author', {
        models: [DEFAULT_MODEL, SECOND_MODEL],
        servers: [BACKOFFICE_SERVER],
      });

      await setRoleRights(app, admin, authorRole.id, { managePlugins: true });
      const jiraGrant = { kind: 'server', server: LOGS_SERVER } as const;

      await grantTo(
        app,
        admin,
        { roleId: authorRole.id },
        { effect: 'allow', target: jiraGrant },
      );

      const copierRole = await newRole('copy-copier', {
        models: [DEFAULT_MODEL],
        servers: [BACKOFFICE_SERVER],
      });

      const alisa = await newUser('Alice');
      const kirill = await newUser('Kirill');
      await authorRole.add(alisa);
      await copierRole.add(kirill);

      // Step 1 - Given: Alice's agent with Jira and Sentry on a model Kirill is not allowed, in her
      // plugin given to Kirill; When: Kirill copies the plugin's record; Then: a personal copy with Sentry only and the
      // platform default model, Jira named as dropped and the model named as replaced
      const sent = agentBody(recordName('Incident triage agent'), {
        model: SECOND_MODEL,
        servers: [LOGS_SERVER, BACKOFFICE_SERVER],
        prompt: 'Find the incident in the logs and file a note',
      });

      const original = await createRecord(app, alisa, sent);

      const {
        plugin,
        records: [inPlugin],
      } = await shareThroughPlugin(app, alisa, [original.id], {
        userIds: [kirill.id],
        enabledBy: [kirill],
      });

      if (inPlugin === undefined) throw new Error('no plugin record');

      const copied = await expectBody(
        apiRequest(app, kirill, 'post', `/library/${inPlugin.id}/copy`, {
          language: 'en',
        }),
        201,
        CopyResultSchema,
      );

      expect(copied.record).toMatchObject({
        kind: 'agent',
        name: `${sent.name} — copy`,
        version: 1,
        mine: true,
        plugin: null,
        author: { id: kirill.id },
      });

      expect(copied.record.id).not.toBe(inPlugin.id);

      expect(copied.record.audience).toStrictEqual({
        everyone: false,
        roles: [],
        users: [],
      });

      expect(copied.record.content).toEqual({
        ...sent.content,
        executor: 'model',
        servers: [BACKOFFICE_SERVER],
        model: DEFAULT_MODEL,
      });

      expect(copied.removedServers).toEqual([
        { subagent: null, servers: [LOGS_SERVER] },
      ]);

      expect(copied.replacedModels).toEqual([
        { subagent: null, from: SECOND_MODEL, to: DEFAULT_MODEL },
      ]);

      const pluginRecordNow = await getRecord(app, alisa, inPlugin.id);
      expect(pluginRecordNow.version).toBe(1);

      expect(pluginRecordNow.content).toEqual({
        ...sent.content,
        executor: 'model',
      });

      // Step 2 - When: Alice saves a new version of the plugin's record and releases it; Then: Kirill's copy is as it was
      const edited = await putRecord(app, alisa, inPlugin.id, {
        ...sent,
        content: { ...sent.content, prompt: 'New prompt of the original' },
        version: 1,
      });

      expect(edited.version).toBe(2);
      await releasePlugin(app, alisa, plugin.id);
      const copyNow = await getRecord(app, kirill, copied.record.id);
      expect(copyNow.version).toBe(1);
      expect(copyNow.content).toEqual(copied.record.content);

      // Step 3 (reject row) - When: Alice saves a new agent with the tracker by a direct call; Then: 422 and no record
      const refusedName = recordName('Agent with the tracker');

      await expectRefusal(
        apiRequest(
          app,
          alisa,
          'post',
          '/library',
          agentBody(refusedName, {
            model: DEFAULT_MODEL,
            servers: [TRACKER_SERVER],
          }),
        ),
        422,
        'RECORD_REJECTED',
        'server_not_allowed',
      );

      expect(
        await countRows(
          'SELECT count(*) FROM app.agents WHERE name = $1',
          refusedName,
        ),
      ).toBe(0);

      // Step 4 (pass row) - Given: the administrator takes Alice's Jira right away (a new record with Jira is now
      // refused, so the loss reached the rule); When: she saves a prompt edit of her personal original that keeps Jira;
      // Then: 200, the version up by one, Jira still in the record
      await revokeFrom(app, admin, { roleId: authorRole.id }, jiraGrant);

      await expectRefusal(
        apiRequest(
          app,
          alisa,
          'post',
          '/library',
          agentBody(recordName('New agent with Jira'), {
            model: DEFAULT_MODEL,
            servers: [LOGS_SERVER],
          }),
        ),
        422,
        'RECORD_REJECTED',
        'server_not_allowed',
      );

      const keptPrompt = 'Prompt edit after losing Jira';

      const kept = await putRecord(app, alisa, original.id, {
        ...sent,
        content: { ...sent.content, prompt: keptPrompt },
        version: 1,
      });

      expect(kept.version).toBe(2);

      expect(kept.content).toEqual({
        ...sent.content,
        executor: 'model',
        prompt: keptPrompt,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "a stale save is refused and changes nothing, and a record's whole life leaves exactly one prompt-free audit event per action",
    async () => {
      const { app, pool } = harness;
      const anya = await newUser('Anya');
      await (await leadRole('library-int5')).add(anya);

      // Step 1 (UC-E5)
      const sent = agentBody(recordName('Two tabs agent'), {
        model: DEFAULT_MODEL,
      });

      const record = await createRecord(app, anya, sent);

      const saveFrom = (
        version: number,
        prompt: string,
        servers = [] as string[],
      ) =>
        apiRequest(app, anya, 'put', `/library/${record.id}`, {
          ...sent,
          content: { ...sent.content, prompt, servers },
          version,
        });

      for (const version of [1, 2]) {
        await expectBody(
          saveFrom(version, `Edit ${version}`),
          200,
          RecordDetailSchema,
        );
      }

      const eventsBefore = (await auditOfRecord(pool, record.id)).length;

      const first = await expectBody(
        saveFrom(3, 'First tab edit'),
        200,
        RecordDetailSchema,
      );

      expect(first.version).toBe(4);

      const conflict = await expectRefusal(
        saveFrom(3, 'Second tab edit'),
        409,
        'RECORD_VERSION_CONFLICT',
      );

      const olderConflict = await expectRefusal(
        saveFrom(1, 'Old tab edit'),
        409,
        'RECORD_VERSION_CONFLICT',
      );

      expect(olderConflict).toBe(conflict);

      await expectRefusal(
        saveFrom(4, 'Edit with a foreign server', [TRACKER_SERVER]),
        422,
        'RECORD_REJECTED',
        'server_not_allowed',
      );

      const stored = await getRecord(app, anya, record.id);
      expect(stored.version).toBe(4);
      expect(stored.content).toMatchObject({ prompt: 'First tab edit' });

      // every save is its own version row by Anya, earlier rows are untouched, and neither
      // the 409 nor the 422 left a version
      const { rows: versions } = await pool.query<{
        number: number;
        authorId: string | null;
        prompt: string;
      }>(
        `SELECT number, author_id AS "authorId", content->>'prompt' AS prompt FROM app.agent_versions
          WHERE agent_id = $1 ORDER BY number`,
        [record.id],
      );

      expect(versions).toEqual([
        { number: 1, authorId: anya.id, prompt: sent.content.prompt },
        { number: 2, authorId: anya.id, prompt: 'Edit 1' },
        { number: 3, authorId: anya.id, prompt: 'Edit 2' },
        { number: 4, authorId: anya.id, prompt: 'First tab edit' },
      ]);

      const eventsAfter = await auditOfRecord(pool, record.id);
      expect(eventsAfter).toHaveLength(eventsBefore + 1);

      expect(eventsAfter.at(-1)).toMatchObject({
        kind: 'library_update',
        after: { version: 4 },
      });

      // Step 2 - Given: Anya creates an agent with a distinctive prompt and description, edits it, copies it into
      // her plugin and deletes it; Then: exactly four events in order, the copy's about the copy with the original as
      // `copiedFrom` and the plugin, none holding the prompt or the description
      const promptPhrase = `Secret prompt phrase ${randomUUID()}`;
      const descriptionPhrase = `Special description ${randomUUID()}`;

      const lifeSent = {
        ...agentBody(recordName('Whole life agent'), {
          model: DEFAULT_MODEL,
          prompt: promptPhrase,
        }),
        description: descriptionPhrase,
      };

      const life = await createRecord(app, anya, lifeSent);

      await putRecord(app, anya, life.id, {
        ...lifeSent,
        content: { ...lifeSent.content, prompt: `${promptPhrase} - edit` },
        version: 1,
      });

      const plugin = await createPlugin(app, anya, pluginName('life'));
      const copy = await copyIntoPlugin(app, anya, life.id, plugin.id);

      const deleted = await apiRequest(
        app,
        anya,
        'delete',
        `/library/${life.id}`,
      );

      expect(deleted.status).toBe(204);

      const { rows: lifeEvents } = await pool.query<{
        kind: string;
        actor: string;
        objectId: string;
        before: Record<string, unknown> | null;
        after: Record<string, unknown> | null;
      }>(
        `SELECT kind, actor, object_id AS "objectId", before, after FROM app.audit_events
          WHERE object_type = 'library_record' AND (object_id = $1 OR after->>'copiedFrom' = $1)
          ORDER BY at, id`,
        [life.id],
      );

      expect(lifeEvents.map((event) => event.kind)).toEqual([
        'library_create',
        'library_update',
        'library_copy',
        'library_delete',
      ]);

      expect(lifeEvents[2]).toMatchObject({
        actor: anya.id,
        objectId: copy.id,
        after: { copiedFrom: life.id, pluginId: plugin.id, ownerId: anya.id },
      });

      for (const event of lifeEvents) {
        const written = JSON.stringify([event.before, event.after]);
        expect(written, event.kind).not.toContain(promptPhrase);
        expect(written, event.kind).not.toContain(descriptionPhrase);

        expect(event.after ?? event.before, event.kind).toEqual(
          expect.objectContaining({
            ownerId: expect.any(String),
            version: expect.any(Number),
            name: expect.any(String),
          }),
        );
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "personal records, one plugin's records and the company's plugins are each a name group, case-insensitive, and a deleted record frees its name",
    async () => {
      const { app } = harness;
      const lead = await leadRole('library-int6');
      const anya = await newUser('Anya');
      const boris = await newUser('Boris');
      await lead.add(anya);
      await lead.add(boris);
      const name = recordName('Summary');

      const personal = await createRecord(
        app,
        anya,
        agentBody(name, { model: DEFAULT_MODEL }),
      );

      const plugin = await createPlugin(app, anya, pluginName('names'));

      // Rows: [what, request, status, errorCode]
      const rows: readonly [
        string,
        () => Promise<Response>,
        number,
        string?,
      ][] = [
        [
          'another user takes the name for his personal record',
          () =>
            apiRequest(
              app,
              boris,
              'post',
              '/library',
              agentBody(name, { model: DEFAULT_MODEL }),
            ),
          201,
        ],
        [
          "the personal record's name in the owner's plugin",
          () =>
            apiRequest(app, anya, 'post', `/library/${personal.id}/copy`, {
              language: 'en',
              pluginId: plugin.id,
            }),
          201,
        ],
        [
          'the same record into the same plugin again',
          () =>
            apiRequest(app, anya, 'post', `/library/${personal.id}/copy`, {
              language: 'en',
              pluginId: plugin.id,
            }),
          409,
          'RECORD_NAME_TAKEN',
        ],
        [
          "another lead's plugin under a taken plugin name",
          () =>
            apiRequest(app, boris, 'post', '/library', {
              kind: 'plugin',
              name: plugin.name.toUpperCase(),
              description: 'Namesake',
            }),
          409,
          'RECORD_NAME_TAKEN',
        ],
        [
          "a plugin under the name of the lead's personal record",
          () =>
            apiRequest(app, anya, 'post', '/library', {
              kind: 'plugin',
              name,
              description: 'Namesake of a personal record',
            }),
          201,
        ],
      ];

      for (const [what, request, status, errorCode] of rows) {
        if (errorCode === undefined) {
          expect((await request()).status, what).toBe(status);
        } else {
          await expectRefusal(request(), status, errorCode);
        }
      }

      // Then: a deleted record frees its name - in the personal group and in the plugin's group
      expect(
        (await apiRequest(app, anya, 'delete', `/library/${personal.id}`))
          .status,
      ).toBe(204);

      const successor = await createRecord(
        app,
        anya,
        agentBody(name, { model: DEFAULT_MODEL }),
      );

      const [inPlugin] =
        (await getRecord(app, anya, plugin.id)).composition?.records ?? [];

      if (inPlugin === undefined) throw new Error('no plugin record');

      expect(
        (await apiRequest(app, anya, 'delete', `/library/${inPlugin.id}`))
          .status,
      ).toBe(204);

      expect(
        (
          await copyIntoPlugin(app, anya, successor.id, plugin.id)
        ).name.toLowerCase(),
      ).toBe(name.toLowerCase());
    },
    TEST_TIMEOUT_MS,
  );
});
