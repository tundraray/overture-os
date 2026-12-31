import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { applyMigrations } from '../src/index';

import { ScratchDatabases, withDatabase } from './support/scratch-db';

/** Creating, migrating and dropping a scratch database. */
const ROW_TIMEOUT_MS = 120_000;

/** SQLSTATE of a refused reference and of a missing required value. */
const FOREIGN_KEY_VIOLATION = '23503';
const NOT_NULL_VIOLATION = '23502';

/** The SQLSTATE a statement fails with, or `'accepted'`. */
async function outcomeOf(
  client: pg.Client,
  sql: string,
  params: unknown[],
): Promise<string> {
  try {
    await client.query(sql, params);
    return 'accepted';
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
}

const insertTask = `INSERT INTO app.runtime_tasks (task_id, type, owner_id, root_id, depth, input)
  VALUES ($1, 'dc12.test', $2, $1, 0, '{}')`;

/** Version 1 of the default agent `chat`, a row of the built-in rows migration. */
const CHAT_VERSION_ID = '90a4ae92-8807-4f4c-91da-83edcf45b5f0';

const insertRootConversation = `INSERT INTO app.conversations
  (id, owner_id, parent_id, start_call_id, title, updated_at, name, description, model, agent_version_id)
  VALUES ($1, $2, $3, $4, $5, $6, 'chat', '', 'p/m', $7)`;

const insertLedgerRow = `INSERT INTO app.runtime_model_calls
  (call_id, owner_id, task_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
  VALUES ($1, $2, NULL, 'p/m', 1, 0, 0, 0, 0)`;

const insertGrant = `INSERT INTO app.access_grants (user_id, effect, target_kind, server) VALUES ($1, 'allow', 'server', $2)`;

describe('data-model / schema: the database holds the references the design names', () => {
  // AC: "The database refuses a row whose owner is not a user, whose parent is not a conversation, or a grant on an
  //   unregistered MCP server; deleting an MCP server deletes the grants on it."
  // Behavior: a scratch database migrated by the initial set -> raw INSERTs with a dangling reference -> the database
  //   rejects each with a foreign-key violation and the table stays unchanged; a null owner is refused for a
  //   conversation;
  //   deleting a registered MCP server removes its grants in the same statement.
  // Catches: a reference left as free text or a missing foreign key - an invented owner id, a parent that is no
  // conversation or a
  //   grant on a server nobody registered is stored and the isolation rules built on those rows silently stop meaning
  //   anything;
  //   a server delete that leaves orphan grants now that no code removes them by hand.
  // Verification items (rows of one table-driven case, one scratch database, cases do not share rows):
  // - conversations: owner that is not in `identity_users`, parent that is not a conversation, null owner -> each
  //   rejected
  // - runtime_tasks and runtime_model_calls: owner that is not in `identity_users` -> rejected
  // - mcp_accounts: owner that is not in `identity_users` -> rejected
  // - access_grants: a grant on a server name that is not in `mcp_servers` -> rejected
  // - access_grants: delete the registered server -> its grants are gone, grants of another server stay
  // - models: delete a provider that still has a model -> refused by the database (restrict)
  // @category: core-functionality
  // @dependency: migrations (initial set), Postgres
  // @complexity: medium
  const scratch = new ScratchDatabases();
  let url: string;

  beforeAll(async () => {
    url = await scratch.create();
    await applyMigrations(url);
  }, ROW_TIMEOUT_MS);

  afterAll(() => scratch.dropAll(), ROW_TIMEOUT_MS);

  it(
    'the database rejects a foreign owner, a missing parent, a conversation without an owner and a grant on an unregistered server, and a server delete removes its grants',
    async () => {
      await withDatabase(url, async (client) => {
        // Given: one user, one task of hers, two registered MCP servers, a provider with a model
        const {
          rows: [user],
        } = await client.query<{ id: string }>(
          `INSERT INTO app.identity_users (email, login) VALUES ('dc12@test.local', 'dc12') RETURNING id`,
        );

        const taskId = randomUUID();
        await client.query(insertTask, [taskId, user.id]);

        for (const server of ['dc12-logs', 'dc12-other']) {
          await client.query(
            `INSERT INTO app.mcp_servers (name, url, mode, shared_token) VALUES ($1, 'http://localhost', 'shared', 't')`,
            [server],
          );

          await client.query(insertGrant, [user.id, server]);
        }

        await client.query(
          `INSERT INTO app.model_providers (name, kind) VALUES ('dc12', 'anthropic')`,
        );

        await client.query(
          `INSERT INTO app.models (id, provider, name, input_usd_per_mtok, output_usd_per_mtok,
             cache_write_usd_per_mtok, cache_read_usd_per_mtok) VALUES ('dc12/m', 'dc12', 'M', 0, 0, 0, 0)`,
        );

        const nobody = randomUUID();

        const root = (ownerId: string | null, parentId: string | null) => [
          taskId,
          ownerId,
          parentId,
          parentId === null ? null : 'call-1',
          parentId === null ? '' : null,
          parentId === null ? new Date() : null,
          CHAT_VERSION_ID,
        ];

        // When: each statement is tried on its own
        const rows: [string, string, unknown[], string][] = [
          [
            'conversation of an owner who is no user',
            insertRootConversation,
            root(nobody, null),
            FOREIGN_KEY_VIOLATION,
          ],
          [
            'conversation whose parent is no conversation',
            insertRootConversation,
            root(user.id, randomUUID()),
            FOREIGN_KEY_VIOLATION,
          ],
          [
            'conversation without an owner',
            insertRootConversation,
            root(null, null),
            NOT_NULL_VIOLATION,
          ],
          [
            'task of an owner who is no user',
            insertTask,
            [randomUUID(), nobody],
            FOREIGN_KEY_VIOLATION,
          ],
          [
            'ledger row of an owner who is no user',
            insertLedgerRow,
            [randomUUID(), nobody],
            FOREIGN_KEY_VIOLATION,
          ],
          [
            'mcp account of an owner who is no user',
            `INSERT INTO app.mcp_accounts (owner_id, server, access_token) VALUES ($1, 'dc12-logs', 't')`,
            [nobody],
            FOREIGN_KEY_VIOLATION,
          ],
          [
            'grant on an unregistered server',
            insertGrant,
            [user.id, 'dc12-nobody'],
            FOREIGN_KEY_VIOLATION,
          ],
          [
            'delete of a provider that has a model',
            `DELETE FROM app.model_providers WHERE name = $1`,
            ['dc12'],
            FOREIGN_KEY_VIOLATION,
          ],
        ];

        const outcomes: Record<string, string> = {};

        for (const [name, sql, params] of rows) {
          outcomes[name] = await outcomeOf(client, sql, params);
        }

        // Then: each is refused as the design's references say
        expect(outcomes).toEqual(
          Object.fromEntries(
            rows.map(([name, , , expected]) => [name, expected]),
          ),
        );

        // When: a registered server is deleted; Then: its grants are gone, the other server's stay
        await client.query(
          `DELETE FROM app.mcp_servers WHERE name = 'dc12-logs'`,
        );

        const { rows: grants } = await client.query<{ server: string }>(
          "SELECT server FROM app.access_grants WHERE server LIKE 'dc12-%' ORDER BY server",
        );

        expect(grants).toEqual([{ server: 'dc12-other' }]);
      });
    },
    ROW_TIMEOUT_MS,
  );
});
