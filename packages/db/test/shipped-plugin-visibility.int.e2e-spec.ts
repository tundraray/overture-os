// The parts of a shipped plugin are seen only by the user who turned it on. Integration on real Postgres, in a scratch database of its own:
// the one visibility condition of `AgentsRepository.findVisible`, which every list, read by id and agent start goes through.
// The plugins of the users themselves, their holders and releases: `plugins-visibility.int.e2e-spec.ts`.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AgentsRepository,
  applyMigrations,
  createDatabase,
  Db,
  type DatabaseConnection,
  type LibraryViewer,
} from '../src/index';
import { insertTestPlugin, type TestPlugin } from '../src/testing';

import { ScratchDatabases } from './support/scratch-db';

/** Creating, migrating and dropping a scratch database. */
const DATABASE_TIMEOUT_MS = 120_000;

describe('a shipped plugin in the list of a user (findVisible)', () => {
  const scratch = new ScratchDatabases();
  let connection: DatabaseConnection;
  let repository: AgentsRepository;
  let plugin: TestPlugin;

  beforeAll(async () => {
    const url = await scratch.create();
    await applyMigrations(url);
    connection = createDatabase({ connectionString: url, poolMax: 2 });
    repository = new AgentsRepository(new Db(connection.db));
    plugin = await insertTestPlugin(connection.db);
  }, DATABASE_TIMEOUT_MS);

  afterAll(async () => {
    await connection?.close();
    await scratch.dropAll();
  }, DATABASE_TIMEOUT_MS);

  async function newViewer(login: string): Promise<LibraryViewer> {
    const { rows } = await connection.pool.query<{ id: string }>(
      'INSERT INTO app.identity_users (email, login) VALUES ($1, $2) RETURNING id',
      [`${login}@test.local`, login],
    );

    return { id: rows[0].id, active: true, roleIds: [] };
  }

  /** Which records of the plugin the viewer's list holds, and which of them he reads by id. */
  async function seenBy(viewer: LibraryViewer) {
    const records = [
      ['plugin', plugin.pluginId],
      ['app', plugin.appId],
      ['skill', plugin.skillId],
    ] as const;

    const listed = new Set(
      (await repository.findVisible(viewer)).map(({ id }) => id),
    );

    const read: string[] = [];

    for (const [label, id] of records) {
      if ((await repository.findVisible(viewer, id)).length > 0) {
        read.push(label);
      }
    }

    return {
      listed: records.flatMap(([label, id]) => (listed.has(id) ? [label] : [])),
      read,
    };
  }

  // Catches: the app and the skill of a shipped plugin, which has no owner, shown as built-in records to a user who never turned it on;
  //   one user's enablement opening them to another; the parts left in the list after the user turned the plugin off.
  it('shows the app and the skill only to the user who turned the plugin on, and until he turns it off', async () => {
    const holder = await newViewer('holder');
    const colleague = await newViewer('colleague');
    const pluginOnly = { listed: ['plugin'], read: ['plugin'] };

    const whole = {
      listed: ['plugin', 'app', 'skill'],
      read: ['plugin', 'app', 'skill'],
    };

    expect(await seenBy(holder)).toEqual(pluginOnly);

    await repository.enablePlugin(holder.id, plugin.pluginId);
    expect(await seenBy(holder)).toEqual(whole);
    expect(await seenBy(colleague)).toEqual(pluginOnly);

    await repository.disablePlugin(holder.id, plugin.pluginId);
    expect(await seenBy(holder)).toEqual(pluginOnly);
  });
});
