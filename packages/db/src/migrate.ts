import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

/**
 * The migrations next to this module: `packages/db/src/migrations` from source; the build of `apps/api`
 * copies them next to its bundle (`dist/migrations`), so the same relative path holds for both.
 */
const MIGRATIONS_FOLDER = fileURLToPath(
  new URL('./migrations', import.meta.url),
);

/** Constant key of the advisory lock that serialises concurrent migrators across processes. */
const MIGRATION_LOCK_KEY = 4_200_310_031;

/**
 * The only way migrations are applied: a dedicated connection holding a session
 * advisory lock runs the drizzle migrator (all pending files in one transaction, journal in
 * schema `app`). Closing the connection releases the lock.
 */
export async function applyMigrations(databaseUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);

    await migrate(drizzle({ client }), {
      migrationsFolder: MIGRATIONS_FOLDER,
      migrationsSchema: 'app',
    });
  } finally {
    await client.end();
  }
}
