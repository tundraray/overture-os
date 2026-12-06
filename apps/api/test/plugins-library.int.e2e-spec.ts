// plugins / plugins - integration (real Postgres, the real AppModule over HTTP)
// Design Doc: docs/features/plugins/design-plugins.md, KD-4 (release and rollback), KD-6 (who shares with whom), KD-7 (who leads),
//   KD-9 (what a plugin's record may name), Tests, Security Considerations.
// Test Type: Integration. What the visibility condition answers for each state of the rows is proven once, below HTTP, in
//   `packages/db/test/plugins-visibility.int.e2e-spec.ts`; the pure rules of the release and the rollback in `src/library/plugin-rules.spec.ts`;
//   who may give a plugin to whom in `src/library/audience-rules.spec.ts`. This file proves what only the service and the routes see: the
//   50-record bound, that a rollback reaches a recipient's list, and the refusals of every lead action to the wrong employee. That no route
//   writes a record without an owner is a row of INT-1 in `custom-agents-library.int.e2e-spec.ts`.
// Harness (apps/api/test/support/*): one `createTestApp()` per file, workers off (nothing runs a model), against the test database of
//   `vitest.config.e2e.ts`; never the development database (CLAUDE.md, Tests).

import { randomUUID } from 'node:crypto';
import {
  RecordDetailSchema,
  type RecordDetail,
  type RecordSummary,
} from '@overture-os/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowRole, removeRunRows } from './support/access';
import { expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  agentBody,
  copyIntoPlugin,
  createPlugin,
  createRecord,
  getRecord,
  listLibrary,
  pluginName,
  putRecord,
  recordName,
  releasePlugin,
  setPluginAudience,
  setPluginEnabled,
  setRoleRights,
} from './support/library';
import {
  apiRequest,
  createEmployee,
  seedSuperAdmin,
  type Session,
} from './support/session';

/** Bound of one test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

describe('plugins: release, rollback and the lead rights over HTTP', () => {
  let harness: TestApp;
  let admin: Session;
  /** Leads plugins (a role with `managePlugins`), not an administrator. */
  let lead: Session;
  /** A holder who turned the plugin on. */
  let recipient: Session;
  /** Neither a holder nor a lead. */
  let stranger: Session;
  const users: string[] = [];
  const roles: string[] = [];

  beforeAll(async () => {
    harness = await createTestApp();
    admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);
    const leads = await allowRole(harness.app, admin, {
      name: 'plugin-leads',
      models: [],
      servers: [],
    });
    roles.push(leads.id);
    await setRoleRights(harness.app, admin, leads.id, { managePlugins: true });
    lead = await createEmployee(harness.app, admin);
    recipient = await createEmployee(harness.app, admin);
    stranger = await createEmployee(harness.app, admin);
    users.push(lead.id, recipient.id, stranger.id);
    await leads.add(lead);
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (harness === undefined) return;
    try {
      await removeRunRows(harness.pool, { models: [], roles, users });
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  /** A personal skill of `session` with this text. */
  function skill(session: Session, text: string): Promise<RecordDetail> {
    return createRecord(harness.app, session, {
      kind: 'skill',
      name: recordName('Skill'),
      description: 'A plugin skill',
      offerInChat: true,
      content: { text, parts: [], scripts: [] },
    });
  }

  /** A plugin of the lead holding a copy of a new skill of his, released once and given to the recipient, who turned it on. */
  async function givenPlugin(): Promise<{
    plugin: RecordDetail;
    member: RecordDetail;
  }> {
    const plugin = await createPlugin(harness.app, lead, pluginName('sre'));
    const source = await skill(lead, 'Instruction v1');
    const member = await copyIntoPlugin(
      harness.app,
      lead,
      source.id,
      plugin.id,
    );
    await releasePlugin(harness.app, lead, plugin.id);
    await setPluginAudience(harness.app, lead, plugin.id, {
      userIds: [recipient.id],
    });
    await setPluginEnabled(harness.app, recipient, plugin.id);
    return { plugin: await getRecord(harness.app, lead, plugin.id), member };
  }

  /** The member as the recipient's list holds it: `version` and the skill's text, or `null` when it is not there. */
  async function seenByRecipient(
    memberId: string,
  ): Promise<{ version: number; text: string } | null> {
    const row = (await listLibrary(harness.app, recipient)).find(
      (record: RecordSummary) => record.id === memberId,
    );
    if (row === undefined) return null;
    const detail = await getRecord(harness.app, recipient, memberId);
    return {
      version: detail.version,
      text: detail.kind === 'skill' ? detail.content.text : detail.kind,
    };
  }

  it(
    'release: a plugin with 51 records is refused with 400 and no version is made (PLUGIN_RECORDS_MAX)',
    async () => {
      // AC: design-plugins.md, plugin composition — at most 50 records; catches a release past the bound written as a version.
      const plugin = await createPlugin(harness.app, lead, pluginName('big'));
      const source = await skill(lead, 'Instruction');
      const member = await copyIntoPlugin(
        harness.app,
        lead,
        source.id,
        plugin.id,
      );
      // 50 more live records of the plugin, cloned from the first in SQL: the bound is the release's, not the copy's.
      for (let n = 2; n <= 51; n += 1) {
        const { rows } = await harness.pool.query<{ id: string }>(
          `INSERT INTO app.agents (kind, owner_id, name, description, offer_in_chat, plugin_id)
           SELECT kind, owner_id, name || ' ' || $2::text, description, offer_in_chat, plugin_id FROM app.agents WHERE id = $1
           RETURNING id`,
          [member.id, n],
        );
        const clone = rows[0].id;
        const version = await harness.pool.query<{ id: string }>(
          `INSERT INTO app.agent_versions (agent_id, number, content, author_id)
           SELECT $2, 1, v.content, v.author_id FROM app.agent_versions v JOIN app.agents a ON a.active_version_id = v.id WHERE a.id = $1
           RETURNING id`,
          [member.id, clone],
        );
        await harness.pool.query(
          'UPDATE app.agents SET active_version_id = $2 WHERE id = $1',
          [clone, version.rows[0].id],
        );
      }

      const refused = await expectError(
        apiRequest(harness.app, lead, 'put', `/library/${plugin.id}`, {
          kind: 'plugin',
          name: plugin.name,
          description: plugin.description,
          version: plugin.version,
          content: { servers: [] },
        }),
        400,
      );

      expect(refused.errorCode).toBe('VALIDATION_FAILED');
      expect((await getRecord(harness.app, lead, plugin.id)).version).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'rollback: the recipient gets the previous release back, the next release takes the next number (KD-4)',
    async () => {
      // AC-12.1, AC-13.1, AC-14.1, AC-14.2. Catches: a list that serves the record's active version instead of the release's; a rollback that
      //   does not reach the recipient; a release after a rollback that reuses a number.
      const { plugin, member } = await givenPlugin();
      expect(plugin.version).toBe(2);
      const memberNow = await getRecord(harness.app, lead, member.id);
      await putRecord(harness.app, lead, member.id, {
        kind: 'skill',
        name: memberNow.name,
        description: memberNow.description,
        version: memberNow.version,
        offerInChat: true,
        content: { text: 'Instruction v2', parts: [], scripts: [] },
      });

      // The edit is a draft until released.
      expect(await seenByRecipient(member.id)).toEqual({
        version: 1,
        text: 'Instruction v1',
      });
      const third = await releasePlugin(harness.app, lead, plugin.id);
      expect(third.version).toBe(3);
      expect(await seenByRecipient(member.id)).toEqual({
        version: 2,
        text: 'Instruction v2',
      });

      const rolledBack = await expectBody(
        apiRequest(
          harness.app,
          lead,
          'post',
          `/library/${plugin.id}/rollback`,
          {
            version: 3,
          },
        ),
        200,
        RecordDetailSchema,
      );
      expect(rolledBack.version).toBe(2);
      expect(await seenByRecipient(member.id)).toEqual({
        version: 1,
        text: 'Instruction v1',
      });

      const fourth = await releasePlugin(harness.app, lead, plugin.id);
      expect(fourth.version).toBe(4);
      expect(await seenByRecipient(member.id)).toEqual({
        version: 2,
        text: 'Instruction v2',
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'rights: every lead action from the wrong employee is refused and changes nothing (NFR-02, AC-15.2, AC-16.1)',
    async () => {
      // Catches: a recipient who edits, releases, rolls back, deletes or reshares a plugin he only holds; an employee without the right who
      //   creates a plugin; a lead without the admin right who gives a plugin to a role (the rule's other rows: audience-rules.spec.ts);
      //   an owner without the admin right who gives his own record to a role (design-library KD-10); a plugin's agent that preloads the lead's personal skill, which recipients would then get
      //   (FR-10, KD-9: 422 `skill_not_visible`); an employee who turns on, reads or releases a plugin he cannot see (404, as a missing one).
      const { plugin, member } = await givenPlugin();
      const personal = await skill(lead, 'Personal instruction');
      const memberNow = await getRecord(harness.app, lead, member.id);
      const agentSource = agentBody(recordName('Agent'), { model: null });
      const memberAgent = await copyIntoPlugin(
        harness.app,
        lead,
        (await createRecord(harness.app, lead, agentSource)).id,
        plugin.id,
      );
      const agentEdit = {
        kind: 'agent',
        name: memberAgent.name,
        description: memberAgent.description,
        version: memberAgent.version,
        content: { ...agentSource.content, skills: [personal.id] },
      };
      const release = {
        kind: 'plugin',
        name: plugin.name,
        description: plugin.description,
        version: plugin.version,
        content: { servers: [] },
      };
      const memberEdit = {
        kind: 'skill',
        name: memberNow.name,
        description: memberNow.description,
        version: memberNow.version,
        offerInChat: true,
        content: { text: 'Forged', parts: [], scripts: [] },
      };
      const { id: roleId } = await allowRole(harness.app, admin, {
        name: 'plugin-holders',
        models: [],
        servers: [],
      });
      roles.push(roleId);
      const audience = { everyone: false, roleIds: [], userIds: [] };
      const cases: [
        string,
        Session,
        'get' | 'put' | 'post' | 'delete',
        string,
        object | undefined,
      ][] = [
        [
          'recipient releases',
          recipient,
          'put',
          `/library/${plugin.id}`,
          release,
        ],
        [
          'recipient edits a record',
          recipient,
          'put',
          `/library/${member.id}`,
          memberEdit,
        ],
        [
          'recipient deletes a record',
          recipient,
          'delete',
          `/library/${member.id}`,
          undefined,
        ],
        [
          'recipient rolls back',
          recipient,
          'post',
          `/library/${plugin.id}/rollback`,
          { version: plugin.version },
        ],
        [
          'recipient shares',
          recipient,
          'put',
          `/library/${plugin.id}/audience`,
          audience,
        ],
        [
          'stranger creates a plugin',
          stranger,
          'post',
          '/library',
          { kind: 'plugin', name: pluginName('x'), description: 'x' },
        ],
        [
          'lead gives a role',
          lead,
          'put',
          `/library/${plugin.id}/audience`,
          { ...audience, roleIds: [roleId] },
        ],
        [
          'owner without the admin right gives his own record a role',
          lead,
          'put',
          `/library/${personal.id}/audience`,
          { ...audience, roleIds: [roleId] },
        ],
        [
          'lead preloads a personal skill in a plugin agent',
          lead,
          'put',
          `/library/${memberAgent.id}`,
          agentEdit,
        ],
        [
          'stranger turns it on',
          stranger,
          'put',
          `/library/${plugin.id}/enabled`,
          { enabled: true },
        ],
        [
          'stranger reads it',
          stranger,
          'get',
          `/library/${plugin.id}`,
          undefined,
        ],
        [
          'stranger releases',
          stranger,
          'put',
          `/library/${plugin.id}`,
          release,
        ],
      ];

      /** `errorCode`, and `/reason` when the refusal names one. */
      const answers: [string, number, string][] = [];
      for (const [label, session, method, path, body] of cases) {
        const response = await apiRequest(
          harness.app,
          session,
          method,
          path,
          body,
        );
        answers.push([
          label,
          response.status,
          [
            (response.body as { errorCode?: string }).errorCode,
            (response.body as { reason?: string }).reason,
          ]
            .filter((part) => part !== undefined)
            .join('/'),
        ]);
      }

      expect(answers).toEqual([
        ['recipient releases', 403, 'RECORD_READ_ONLY'],
        ['recipient edits a record', 403, 'RECORD_READ_ONLY'],
        ['recipient deletes a record', 403, 'RECORD_READ_ONLY'],
        ['recipient rolls back', 403, 'RECORD_READ_ONLY'],
        ['recipient shares', 403, 'RECORD_READ_ONLY'],
        ['stranger creates a plugin', 403, 'RECORD_READ_ONLY'],
        ['lead gives a role', 403, 'ADMIN_REQUIRED'],
        [
          'owner without the admin right gives his own record a role',
          403,
          'ADMIN_REQUIRED',
        ],
        [
          'lead preloads a personal skill in a plugin agent',
          422,
          'RECORD_REJECTED/skill_not_visible',
        ],
        ['stranger turns it on', 404, 'RECORD_NOT_FOUND'],
        ['stranger reads it', 404, 'RECORD_NOT_FOUND'],
        ['stranger releases', 404, 'RECORD_NOT_FOUND'],
      ]);
      // Nothing changed: the release, the record's version and the holders are as before; the personal record has none.
      const after = await getRecord(harness.app, lead, plugin.id);
      expect([
        after.version,
        after.audience.users?.map((user) => user.id),
      ]).toEqual([plugin.version, [recipient.id]]);
      expect([
        (await getRecord(harness.app, lead, member.id)).version,
        (await getRecord(harness.app, lead, memberAgent.id)).version,
      ]).toEqual([memberNow.version, memberAgent.version]);
      expect(
        (await getRecord(harness.app, lead, personal.id)).audience,
      ).toEqual({ everyone: false, roles: [], users: [] });
    },
    TEST_TIMEOUT_MS,
  );
});
