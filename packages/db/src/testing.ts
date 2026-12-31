import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { TestProject } from 'vitest/node';

import { createDatabase, type DatabaseConnection } from './database';
import { applyMigrations } from './migrate';

export type { Database } from './database';
export { DATABASE } from './db.tokens';
export {
  insertTestPlugin,
  removeTestPlugin,
  type TestPlugin,
} from './testing-plugin';

/**
 * Test support of the Postgres suites of every package (`@overture-os/db/testing`): the database address, a
 * test-unique user, a shipped plugin, the Vitest global setups and the polling wait. The child processes of the tests load
 * this file under plain `tsx`, outside Vitest: it imports nothing of Vitest but types.
 */

declare module 'vitest' {
  export interface ProvidedContext {
    /** Six hex digits that end every shared-registry name of this test run (`-t<runId>`). */
    mcpRunId: string;
  }
}

/** Polling of {@link waitFor}. */
const SETTLE_POLL_MS = 25;

/**
 * `DATABASE_URL` of the tests, from the process environment only: a test never falls back to the developer's
 * `apps/api/.env`, so an unset address cannot point a suite at the development database. The only place in the
 * tests that reads it (settings reach `src` as parameters).
 */
export function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set: export the address of a test database before running a Postgres suite',
    );
  }

  return url;
}

/**
 * A fresh, test-unique user: inserts an `identity_users` row with a unique email and login over a short
 * connection and returns its id, so an owner column's foreign key accepts it.
 * Rows of one test never meet another test's.
 */
export async function newUser(): Promise<string> {
  const unique = `e2e-${randomUUID()}`;

  const database = createDatabase({
    connectionString: databaseUrl(),
    poolMax: 1,
  });

  try {
    const { rows } = await database.pool.query<{ id: string }>(
      'insert into app.identity_users (email, login) values ($1, $2) returning id',
      [`${unique}@test.local`, unique],
    );

    return rows[0].id;
  } finally {
    await database.close();
  }
}

/**
 * Vitest global setup of a Postgres suite: applies migrations once, before any test file runs,
 * through the same function as `pnpm db:migrate`.
 */
export async function migrate(): Promise<void> {
  await applyMigrations(databaseUrl());
}

/**
 * Vitest global setup of a suite that writes rows into registries shared with the developer (MCP
 * servers, model providers, models, roles): {@link migrate}, then hands the tests the run id their names
 * end with (`inject('mcpRunId')`, `<name>-t<runId>`); its teardown calls `removeRunRows` with the `LIKE`
 * pattern of those names (`%-t<runId>`), so the developer's database keeps only his own rows.
 */
export function migrateForRun(
  removeRunRows: (
    pool: DatabaseConnection['pool'],
    runRows: string,
  ) => Promise<unknown>,
): (project: TestProject) => Promise<() => Promise<void>> {
  return async (project) => {
    await migrate();
    const runId = randomBytes(3).toString('hex');
    project.provide('mcpRunId', runId);

    return async () => {
      const database = createDatabase({
        connectionString: databaseUrl(),
        poolMax: 1,
      });

      try {
        await removeRunRows(database.pool, `%-t${runId}`);
      } finally {
        await database.close();
      }
    };
  };
}

/**
 * Polls `read` until `done` holds and returns that value; fails naming `what` and the last value
 * after `timeoutMs`. Tests synchronise on rows and latches with it, never on sleeps.
 */
export async function waitFor<T>(
  read: () => Promise<T> | T,
  done: (value: T) => boolean,
  what: string,
  timeoutMs = 30_000,
): Promise<T> {
  // A suite may have set the system time, which stands still then.
  const deadline = performance.now() + timeoutMs;
  let value = await read();

  while (!done(value)) {
    if (performance.now() >= deadline) {
      throw new Error(
        `Timed out after ${timeoutMs} ms waiting for ${what}; last: ${JSON.stringify(
          value instanceof Map ? [...value] : value,
        )}`,
      );
    }

    await delay(SETTLE_POLL_MS);
    value = await read();
  }

  return value;
}
