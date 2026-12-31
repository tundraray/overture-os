import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AgentsRepository,
  applyMigrations,
  createDatabase,
  Db,
  IdentityRolesRepository,
  type DatabaseConnection,
  type LibraryViewer,
  type VisibleAgentRow,
} from '../src/index';

import { ScratchDatabases } from './support/scratch-db';

/** Creating, migrating and dropping a scratch database. */
const WORLD_TIMEOUT_MS = 120_000;

type Label =
  | 'P1'
  | 'P2b'
  | 'P2'
  | 'a1'
  | 'a2'
  | 'a3'
  | 'gone'
  | 'twinDeleted'
  | 'twinLive'
  | 'b1'
  | 'c1'
  | 'pr'
  | 'PE'
  | 'e1';

type ViewerLabel =
  | 'userHolder'
  | 'roleHolder'
  | 'everyoneWithRole'
  | 'everyoneWithoutRoles'
  | 'notEnabled'
  | 'shareRemoved'
  | 'disabled'
  | 'lead'
  | 'personalOwner';

interface World {
  readonly ids: Map<string, Label>;
  /** The viewers' user ids; their `LibraryViewer` is read through `IdentityRolesRepository.ofUser`, as the services do. */
  readonly viewers: Record<ViewerLabel, string>;
}

/** A user row; returns its id. */
async function user(
  client: pg.Client,
  extra: { status?: string } = {},
): Promise<string> {
  const unique = `vis-${Math.random().toString(16).slice(2)}`;

  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO app.identity_users (email, login, status) VALUES ($1, $1, $2) RETURNING id`,
    [`${unique}@test.local`, extra.status ?? 'active'],
  );

  return rows[0].id;
}

/** A role row with these members; returns its id. */
async function role(client: pg.Client, members: string[]): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO app.identity_roles (name) VALUES ($1) RETURNING id`,
    [`vis-${Math.random().toString(16).slice(2)}`],
  );

  for (const member of members) {
    await client.query(
      `INSERT INTO app.identity_role_members (role_id, user_id) VALUES ($1, $2)`,
      [rows[0].id, member],
    );
  }

  return rows[0].id;
}

/** A record with versions 1..n of `contents`; the last is active. Returns the record's and each version's id. */
async function record(
  client: pg.Client,
  row: {
    kind: 'agent' | 'skill' | 'plugin';
    ownerId: string;
    name: string;
    pluginId?: string;
    deleted?: boolean;
  },
  contents: unknown[],
): Promise<{ id: string; versions: string[] }> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO app.agents (kind, owner_id, name, description, plugin_id, deleted_at)
     VALUES ($1, $2, $3, $3, $4, CASE WHEN $5 THEN now() END) RETURNING id`,
    [
      row.kind,
      row.ownerId,
      row.name,
      row.pluginId ?? null,
      row.deleted ?? false,
    ],
  );

  const id = rows[0].id;
  const versions: string[] = [];

  for (const [index, content] of contents.entries()) {
    const version = await client.query<{ id: string }>(
      `INSERT INTO app.agent_versions (agent_id, number, content) VALUES ($1, $2, $3) RETURNING id`,
      [id, index + 1, JSON.stringify(content)],
    );

    versions.push(version.rows[0].id);
  }

  await client.query(
    `UPDATE app.agents SET active_version_id = $2 WHERE id = $1`,
    [id, versions.at(-1)],
  );

  return { id, versions };
}

/** Adds versions to a plugin made with no content yet, the last one active: its releases. */
async function releases(
  client: pg.Client,
  pluginId: string,
  contents: { recordId: string; versionId: string }[][],
): Promise<void> {
  let last = '';

  for (const [index, records] of contents.entries()) {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO app.agent_versions (agent_id, number, content) VALUES ($1, $2, $3) RETURNING id`,
      [pluginId, index + 2, JSON.stringify({ records, servers: [] })],
    );

    last = rows[0].id;
  }

  await client.query(
    `UPDATE app.agents SET active_version_id = $2 WHERE id = $1`,
    [pluginId, last],
  );
}

async function share(
  client: pg.Client,
  agentId: string,
  holder: { userId?: string; roleId?: string; everyone?: boolean },
): Promise<void> {
  await client.query(
    `INSERT INTO app.agent_shares (agent_id, user_id, role_id, everyone) VALUES ($1, $2, $3, $4)`,
    [
      agentId,
      holder.userId ?? null,
      holder.roleId ?? null,
      holder.everyone ?? false,
    ],
  );
}

async function enable(
  client: pg.Client,
  userId: string,
  pluginId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO app.plugin_enablements (user_id, plugin_id) VALUES ($1, $2)`,
    [userId, pluginId],
  );
}

/**
 * The world (all of the plugins' records are owned by `lead`):
 * - P1, released twice: release 1 names a2; release 2 (active) names a1 in version 1 while a1 is active in version 2
 *   (the draft), the
 *   deleted `gone`, both `Twin` (deleted) and `twin` (live), b1 of plugin P2b, the personal record pr, and a3 paired
 *   with a2's version.
 * - PE, a plugin held by "everyone" only, releasing its e1; P1 is held by a user and a role, never by "everyone".
 * - P2b, a plugin nobody holds, releasing its own b1. P2, a deleted plugin held by everyone and turned on, releasing
 *   c1.
 */
async function buildWorld(client: pg.Client): Promise<World> {
  const lead = await user(client);
  const personalOwner = await user(client);

  const viewers = {
    userHolder: await user(client),
    roleHolder: await user(client),
    everyoneWithRole: await user(client),
    everyoneWithoutRoles: await user(client),
    notEnabled: await user(client),
    shareRemoved: await user(client),
    disabled: await user(client, { status: 'disabled' }),
  };

  const holders = await role(client, [viewers.roleHolder]);
  await role(client, [viewers.everyoneWithRole]);

  const P1 = await record(
    client,
    { kind: 'plugin', ownerId: lead, name: 'sre-tools' },
    [{ records: [], servers: [] }],
  );

  const P2b = await record(
    client,
    { kind: 'plugin', ownerId: lead, name: 'other-tools' },
    [{ records: [], servers: [] }],
  );

  const P2 = await record(
    client,
    { kind: 'plugin', ownerId: lead, name: 'gone-tools', deleted: true },
    [{ records: [], servers: [] }],
  );

  const PE = await record(
    client,
    { kind: 'plugin', ownerId: lead, name: 'everyone-tools' },
    [{ records: [], servers: [] }],
  );

  const member = (name: string, pluginId: string, deleted = false) =>
    record(client, { kind: 'agent', ownerId: lead, name, pluginId, deleted }, [
      { prompt: `${name} v1` },
    ]);

  const a1 = await record(
    client,
    { kind: 'agent', ownerId: lead, name: 'a1', pluginId: P1.id },
    [{ prompt: 'released' }, { prompt: 'draft' }],
  );

  const a2 = await member('a2', P1.id);
  const a3 = await member('a3', P1.id);
  const gone = await member('gone', P1.id, true);
  const twinDeleted = await member('Twin', P1.id, true);
  const twinLive = await member('twin', P1.id);
  const b1 = await member('b1', P2b.id);
  const c1 = await member('c1', P2.id);
  const e1 = await member('e1', PE.id);

  const pr = await record(
    client,
    { kind: 'skill', ownerId: personalOwner, name: 'pr' },
    [{ instruction: 'personal' }],
  );

  const pair = (r: { id: string; versions: string[] }, version = 0) => ({
    recordId: r.id,
    versionId: r.versions[version],
  });

  await releases(client, P1.id, [
    [pair(a2)],
    [
      pair(a1, 0),
      pair(gone),
      pair(twinDeleted),
      pair(twinLive),
      pair(b1),
      pair(pr),
      { recordId: a3.id, versionId: a2.versions[0] },
    ],
  ]);

  await releases(client, P2b.id, [[pair(b1)]]);
  await releases(client, P2.id, [[pair(c1)]]);
  await releases(client, PE.id, [[pair(e1)]]);

  await share(client, P1.id, { userId: viewers.userHolder });
  await share(client, P1.id, { userId: viewers.notEnabled });
  await share(client, P1.id, { userId: viewers.disabled });
  await share(client, P1.id, { roleId: holders });
  await share(client, PE.id, { everyone: true });
  await share(client, P1.id, { userId: viewers.shareRemoved });

  await client.query(
    `DELETE FROM app.agent_shares WHERE agent_id = $1 AND user_id = $2`,
    [P1.id, viewers.shareRemoved],
  );

  await share(client, P2.id, { everyone: true });

  for (const viewer of [
    viewers.userHolder,
    viewers.roleHolder,
    viewers.everyoneWithRole,
    viewers.everyoneWithoutRoles,
    viewers.shareRemoved,
    viewers.disabled,
  ]) {
    await enable(client, viewer, P1.id);
    await enable(client, viewer, P2.id);
  }

  for (const viewer of [
    viewers.everyoneWithRole,
    viewers.everyoneWithoutRoles,
    viewers.disabled,
  ]) {
    await enable(client, viewer, PE.id);
  }

  return {
    ids: new Map<string, Label>([
      [P1.id, 'P1'],
      [P2b.id, 'P2b'],
      [P2.id, 'P2'],
      [a1.id, 'a1'],
      [a2.id, 'a2'],
      [a3.id, 'a3'],
      [gone.id, 'gone'],
      [twinDeleted.id, 'twinDeleted'],
      [twinLive.id, 'twinLive'],
      [b1.id, 'b1'],
      [c1.id, 'c1'],
      [pr.id, 'pr'],
      [PE.id, 'PE'],
      [e1.id, 'e1'],
    ]),
    viewers: { ...viewers, lead, personalOwner },
  };
}

/** The viewer as the services build it: his roles through `ofUser`, "All users" among them. */
async function viewerOf(
  roles: IdentityRolesRepository,
  label: ViewerLabel,
  id: string,
): Promise<LibraryViewer> {
  const held = await roles.ofUser(id);
  // The services pass `active: false` for a disabled account; the row's status says the same.
  return {
    id,
    active: label !== 'disabled',
    roleIds: held.map((role) => role.id),
  };
}

/** The rows of the world in the viewer's list as `label@version`, the built-in records left out. */
function seen(world: World, rows: VisibleAgentRow[]): string[] {
  return rows
    .filter((row) => row.ownerId !== null)
    .map((row) => `${world.ids.get(row.id) ?? row.id}@${row.version}`)
    .sort();
}

/** The holder's list with P1 turned on: release 2 in its versions, the draft and everything outside it shut out. */
const P1_RELEASED = ['P1@3', 'PE@2', 'a1@1', 'gone@1', 'twinLive@1'];
/** PE turned on by a viewer who does not hold P1, though he turned P1 on too. */
const PE_RELEASED = ['PE@2', 'e1@1'];

describe('plugins: the one visibility condition of the viewer list (findVisible)', () => {
  const scratch = new ScratchDatabases();
  let connection: DatabaseConnection;
  let repository: AgentsRepository;
  let roles: IdentityRolesRepository;
  let world: World;

  beforeAll(async () => {
    const url = await scratch.create();
    await applyMigrations(url);
    const client = new pg.Client({ connectionString: url });
    await client.connect();

    try {
      world = await buildWorld(client);
    } finally {
      await client.end();
    }

    connection = createDatabase({ connectionString: url, poolMax: 2 });
    const db = new Db(connection.db);
    repository = new AgentsRepository(db);
    roles = new IdentityRolesRepository(db);
  }, WORLD_TIMEOUT_MS);

  afterAll(async () => {
    await connection?.close();
    await scratch.dropAll();
  }, WORLD_TIMEOUT_MS);

  it.each<{
    viewer: ViewerLabel;
    expected: string[];
    builtins: boolean;
  }>([
    { viewer: 'userHolder', expected: P1_RELEASED, builtins: true },
    { viewer: 'roleHolder', expected: P1_RELEASED, builtins: true },
    { viewer: 'everyoneWithRole', expected: PE_RELEASED, builtins: true },
    // "All users" reaches every user, one without an assignment too, as in the rights check.
    { viewer: 'everyoneWithoutRoles', expected: PE_RELEASED, builtins: true },
    { viewer: 'notEnabled', expected: ['P1@3', 'PE@2'], builtins: true },
    { viewer: 'shareRemoved', expected: ['PE@2'], builtins: true },
    { viewer: 'disabled', expected: [], builtins: false },
    // The lead sees his plugins (not the deleted one), but none of their records until he turns one on himself.
    { viewer: 'lead', expected: ['P1@3', 'P2b@2', 'PE@2'], builtins: true },
    { viewer: 'personalOwner', expected: ['PE@2', 'pr@1'], builtins: true },
  ])('$viewer sees $expected', async ({ viewer, expected, builtins }) => {
    const rows = await repository.findVisible(
      await viewerOf(roles, viewer, world.viewers[viewer]),
    );

    expect(seen(world, rows)).toEqual(expected);
    expect(rows.some((row) => row.ownerId === null)).toBe(builtins);
  });

  it.each<{ label: Label; expected: string[] }>([
    { label: 'a1', expected: ['a1@1'] },
    { label: 'a2', expected: [] },
  ])(
    'the holder reads $label by id as $expected',
    async ({ label, expected }) => {
      const id = [...world.ids].find(([, name]) => name === label)?.[0];
      if (id === undefined) throw new Error(`no ${label}`);

      const rows = await repository.findVisible(
        await viewerOf(roles, 'userHolder', world.viewers.userHolder),
        id,
      );

      expect(seen(world, rows)).toEqual(expected);
    },
  );
});
