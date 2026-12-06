// custom-agents / library - API integration (real AppModule + real Postgres, workers off, no model call at all)
// Design Doc: docs/features/custom-agents/design-library.md (v1.0), Test Strategy UC-1..UC-7, UC-E1..UC-E6; after the plugins feature
//   (docs/features/plugins/design-plugins.md, KD-1 .. KD-9) a record reaches a colleague inside a plugin or through the
//   holders its owner sets (design-library.md KD-10).
//   PRD: docs/features/custom-agents/prd.md FR-01..FR-11; docs/features/plugins/prd.md AC-10.3, AC-17.3.
// Test Type: Integration.
//
// Restored by the feature's test run of plugins (2026-11-29): the file was deleted in phase 7 of the plugins part with the old model
//   (sharing a personal record, system records). What still checks live behaviour came back on the new fixtures — a plugin's
//   record given to a colleague (`shareThroughPlugin`) instead of a shared personal record, the built-in records instead of system ones:
//   INT-1 (the walk over every route with a record number, the panel, the built-in records), INT-3 (copy and the server check), INT-5
//   (stale save, versions and the audit of a record's life), and INT-6 (the name groups of the new unique indexes).
//   Left deleted: INT-2 (visibility by role and its changes) — proven at the repository level by the plugins visibility table in
//   `packages/db/test/`; INT-4 (closing access, bans) — the behaviour is gone.
//
// Harness: one `createTestApp({ mcpServers })` against the test Postgres, the real AppModule with the real SessionGuard, `IdentityDirectory`,
//   `AccessService`, `Agents.mcp` and `AuditLog`. Mock boundary: NONE - the model is never called (a record is stored, never run).
//   Servers "Jira" and "Sentry" of the design are the run's `LOGS_SERVER` and `BACKOFFICE_SERVER`; `TRACKER_SERVER` is allowed to nobody.
//   Every case makes its own employees and roles; names carry the run suffix, no check of a global list. `removeRunRows` removes them
//   with what they own (records and plugins go by the owner's cascade).
//
// Proven elsewhere, not repeated here:
//   - 401 without a session and the 403 `ADMIN_REQUIRED` + `access_denied` row of `@AdminOnly()`: the route walk of enterprise-access-identity INT-1.
//   - The save rule, the copy rule (model replacement, copy name), the content schemas: `save-rules.spec.ts`, `copy-rules.spec.ts`,
//       `packages/contracts/src/agents/library.spec.ts`.
//   - The lead's rights on a plugin (a recipient edits, `ADMIN_REQUIRED` of a lead sharing to roles, enabling an invisible plugin, a release's
//       composition): the plugins integration spec of this directory.

import { randomUUID } from 'node:crypto';
import {
  CopyResultSchema,
  RECORD_MAX_TURNS_MAX,
  RecordDetailSchema,
  RecordSummarySchema,
  type RecordDetail,
} from '@overture-os/contracts';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  addModel,
  allowRole,
  grantTo,
  HAIKU_TEST_PRICES,
  removeRunRows,
  revokeFrom,
  runModel,
  type RunRole,
  useRunModels,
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
  createEmployee,
  seedSuperAdmin,
  type Method,
  type Session,
} from './support/session';

/** Bound of one test; the requests settle far sooner. */
const TEST_TIMEOUT_MS = 180_000;

/** The platform's default chat model while the file runs (`useRunModels`): allowed to every role of the file. */
const DEFAULT_MODEL = runModel('haiku');
/** The second model: allowed only to the author's role of INT-3. */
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
 * Every route of the library controllers that takes a record number, with `recordId` in it: the employee's
 * (`/api/library/:id...`, the plugin routes among them) and the panel's (`/api/admin/library/:id`). A route added
 * to either controller with a record number belongs here.
 */
function libraryRoutes(recordId: string): {
  readonly employee: readonly LibraryRoute[];
  readonly panel: readonly LibraryRoute[];
} {
  const update = {
    ...agentBody('Route walk', { model: WALK_MODEL }),
    version: 1,
  };
  return {
    employee: [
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

/** A new employee of the run, signed in and remembered for the cleanup. */
async function newEmployee(name: string): Promise<Session> {
  const session = await createEmployee(harness.app, admin, { name });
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

/** A role with the default model and the right to lead plugins (plugins KD-7). */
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
 * AC-02.1: each route answers the record exactly as it answers a number that does not exist and one that is not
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

const employeeRoutes = (id: string) => libraryRoutes(id).employee;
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

  // ---------------------------------------------------------------------------------------------------------------
  // INT-1: who sees and who may change a record - every route, three actors (table-driven)
  // ---------------------------------------------------------------------------------------------------------------
  // AC: AC-02.1 "Given Anya saved a personal agent, when Boris or an administrator looks for it in the library or asks for it by
  //   number, then there is no record for them, and the answer is the same as for a record that does not exist"; AC-04.2 (a non-administrator changes no built-in record,
  //   also past the interface); data-model DC-22 (an employee without roles sees the default agents; nobody deletes one).
  // Rows:
  //   1. Anya's personal agent: Boris, Vera and the administrator call every employee route with its number (the plugin routes
  //      `rollback`, `restore`, `enabled` among them) -> byte for byte the answer of a missing number and of a non-UUID; in nobody's list.
  //   2. The administrator calls every panel route with it -> the same 404; the panel list does not hold it (an admin's right widens nothing).
  //   3. Boris, no administrator, edits and deletes the default deep agent through the employee routes -> 403 RECORD_READ_ONLY; the panel
  //      routes and the library settings -> 403 ADMIN_REQUIRED; a body shaped as a system record makes a personal record of its
  //      sender, Boris or the administrator, and the administrator's plugin is his (the employee route always writes a record
  //      with an owner; a record without one is created only by the panel and the administrator's chat, design-library KD-11).
  //   4. Dina, with no role, sees the three default agents.
  //   5. The administrator's delete of the default agent `chat` -> 403 RECORD_READ_ONLY (no built-in record has a delete), still there.
  // Catches: a route (existing or added later, the plugin routes included) that reads a record by number without the visibility condition;
  //   a body or status that tells "exists but not yours" from "does not exist"; an administrator right treated as visibility; a
  //   non-administrator who changes a built-in record; a record with no owner made through the employee route; a built-in record deleted.
  it(
    'INT-1: an invisible record answers every employee and panel route exactly as a missing one, a built-in record is read-only to the employee routes, and nobody deletes one',
    async () => {
      const { app } = harness;
      const role = await newRole('library-int1', {
        models: [DEFAULT_MODEL],
        servers: [],
      });
      const anya = await newEmployee('Anya');
      const boris = await newEmployee('Boris');
      const vera = await newEmployee('Vera');
      await role.add(anya);
      await role.add(boris);

      // Row 1 (AC-02.1)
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
        await expectAnsweredAsMissing(actor, employeeRoutes, personal.id);
        expect(await visibleIds(actor)).not.toContain(personal.id);
      }

      // Row 2 (AC-02.1, DC-3)
      await expectAnsweredAsMissing(admin, panelRoutes, personal.id);
      const panelList = await expectBody(
        apiRequest(app, admin, 'get', '/admin/library/system'),
        200,
        z.array(RecordSummarySchema),
      );
      expect(panelList.map((row) => row.id)).not.toContain(personal.id);
      // Nothing of the walk reached the record: no copy, no edit, no audience, no delete.
      expect(stateOf(await getRecord(app, anya, personal.id))).toEqual(before);

      // Row 3 (AC-04.2)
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
      const panelCalls: LibraryRoute[] = [
        ...panelRoutes(builtin.id),
        // The library's setting "max turns" of a new record is the administrator's as well.
        {
          method: 'put',
          path: '/admin/library/settings',
          body: { defaultMaxTurns: 50 },
        },
      ];
      for (const route of panelCalls)
        await expectRefusal(call(boris, route), 403, 'ADMIN_REQUIRED');
      // The administrator's own value outside the contract's bounds is refused before anything is written.
      await expectRefusal(
        apiRequest(app, admin, 'put', '/admin/library/settings', {
          defaultMaxTurns: RECORD_MAX_TURNS_MAX + 1,
        }),
        400,
        'VALIDATION_FAILED',
      );
      // A system-shaped body through the employee route makes a personal record of its sender, the administrator's too, and his plugin
      //   is his as well (plugins KD-2; a system record is created only by POST /api/admin/library and the administrator's chat, KD-11).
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

      // Row 4 (data-model DC-22): the default agents are seen by every enabled employee, one without a role too
      const dina = await newEmployee('Dina');
      const dinaSees = await visibleIds(dina);
      for (const agent of [
        BUILTIN.chat,
        BUILTIN.generalPurpose,
        BUILTIN.deepAgent,
      ])
        expect(dinaSees).toContain(agent.id);

      // Row 5 (AC-12.2, data-model DC-22)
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

  // ---------------------------------------------------------------------------------------------------------------
  // INT-3: the author's real rights reach the rules - copy with replacement, save with an unavailable server
  // ---------------------------------------------------------------------------------------------------------------
  // AC: AC-05.1 (a server the copier has no right on falls out of the copy, and he is told), AC-05.2 (a change of the original leaves the
  //   copy), AC-05.3 (a model the copier may not use becomes the platform default, and he is told), AC-07.1 (a save with a server without
  //   a right is refused, also past the form), AC-07.2 (a server the author only lost the right to stays on an edit).
  //   The original reaches the copier as a plugin's record (plugins KD-1) instead of a shared personal record.
  // Catches: the registry or rights facts not reaching the pure rules, a copy that shares state with its original, a save that rejects an
  //   old server the author only lost the right to, a reject that still writes the record.
  it(
    'INT-3: a copy keeps only the servers and models the copier can use and states what was dropped, and a save checks added servers against the real registry but keeps one the author lost',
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
      const alisa = await newEmployee('Alice');
      const kirill = await newEmployee('Kirill');
      await authorRole.add(alisa);
      await copierRole.add(kirill);

      // Step 1 (UC-4, AC-05.1, AC-05.3) - Given: Alice's agent with Jira and Sentry on a model Kirill is not allowed, in her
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
        // i18n UC-3 (wiring): the route hands the copier's language to the copy rule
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
      expect(pluginRecordNow.content).toEqual(sent.content);

      // Step 2 (AC-05.2) - When: Alice saves a new version of the plugin's record and releases it; Then: Kirill's copy is as it was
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

      // Step 3 (AC-07.1, reject row) - When: Alice saves a new agent with the tracker by a direct call; Then: 422 and no record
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

      // Step 4 (AC-07.2, pass row) - Given: the administrator takes Alice's Jira right away (a new record with Jira is now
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
      expect(kept.content).toEqual({ ...sent.content, prompt: keptPrompt });
    },
    TEST_TIMEOUT_MS,
  );

  // ---------------------------------------------------------------------------------------------------------------
  // INT-5: version conflict and the audit trail of a record's whole life, in the action's transaction
  // ---------------------------------------------------------------------------------------------------------------
  // AC: AC-08.1 (of two tabs on version 3 the second save is a conflict, the record stays in version 4); AC-10.1 (every action of a
  //   record's life writes one audit event without the prompt). Design: UC-E5, UC-6, KD-5, KD-7; data-model DC-16, DC-17.
  //   The life now: create, edit, copy into the author's plugin (plugins KD-9), delete.
  // Catches: a lost update (the version read, not compared); a version that moves on a rejected or conflicting save; a prompt or
  //   description leaked into the audit; an action (copy into a plugin, delete) that writes no event or two.
  it(
    "INT-5: a stale save is refused and changes nothing, and a record's whole life leaves exactly one prompt-free audit event per action",
    async () => {
      const { app, pool } = harness;
      const anya = await newEmployee('Anya');
      await (await leadRole('library-int5')).add(anya);

      // Step 1 (UC-E5, AC-08.1)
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
      for (const version of [1, 2])
        await expectBody(
          saveFrom(version, `Edit ${version}`),
          200,
          RecordDetailSchema,
        );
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
      // data-model DC-16, DC-17: every save is its own version row by Anya, earlier rows are untouched, and neither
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

      // Step 2 (UC-6, AC-10.1) - Given: Anya creates an agent with a distinctive prompt and description, edits it, copies it into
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

  // ---------------------------------------------------------------------------------------------------------------
  // INT-6: a name is unique in its group, regardless of case, among records not deleted (plugins KD-2)
  // ---------------------------------------------------------------------------------------------------------------
  // AC: plugins AC-10.3 (a name taken in the plugin refuses the copy, `own`); KD-2: the groups are an owner's personal records with
  //   his plugins' names apart, the records of one plugin, the plugins of the company; a deleted record frees its name.
  // Catches: an index that counts a deleted row; a personal name that blocks the same name in a plugin of the owner (or the other
  //   way round); two plugins of the company under one name; a second copy of one record into one plugin.
  it(
    "INT-6: personal records, one plugin's records and the company's plugins are each a name group, case-insensitive, and a deleted record frees its name",
    async () => {
      const { app } = harness;
      const lead = await leadRole('library-int6');
      const anya = await newEmployee('Anya');
      const boris = await newEmployee('Boris');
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
          'another employee takes the name for his personal record',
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
        if (errorCode === undefined)
          expect((await request()).status, what).toBe(status);
        else await expectRefusal(request(), status, errorCode);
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
