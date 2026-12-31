# packages/db (`@overture-os/db`)

The one database of the backend: pool, Drizzle client, the `app` schema, migrations and the repositories of every table. `runtime`, `agents` and `apps/api` depend on it; it depends only on `contracts` and `common`.

## Rules here

- Schema: one file per table in `src/schema/`, named after the table (`runtime-tasks.ts`), collected in `src/schema/index.ts`.
- A schema change adds a migration: `pnpm db:generate --name <what_changes>`. A migration that is on `main` is never edited, regenerated or renumbered, nor are its snapshot and journal entry; one of your own branch may be generated again until it is merged.
- After a schema change run `pnpm db:docs`: it refills the generated blocks of `docs/database.md` from the last snapshot and the column comments. A new table first gets its text and an empty block there from the document's owner; CI fails on a document that is behind.
- A migration must run on a database with rows. A generated statement that cannot (a new required column without a default) is corrected by hand before the merge, in the smallest way, and leaves the schema equal to `src/schema`: `identity_sessions.source` in `0003_desktop_sign_in_and_projects` is added with a default that the next statement drops.
- What the generator cannot express lives in its own custom migration (`pnpm db:generate --custom --name <what_it_does>`), written by hand. A new required field in stored jsonb content gets one that fills it in existing rows (`0002_answer_generation_id`, `0004_message_context`).
- The built-in rows the system cannot work without (the super-administrator role, each settings key's default row, the default agents and `deep-research` with their first versions) are written in `0001_builtin_rows`; a new or changed one comes in an added custom migration.
- Postgres refuses U+0000, so text from outside is cleaned on write: every `jsonb` column is `externalJsonb`, every column of free text is `externalText`, and a raw `sql` parameter goes through `storableJson` or `storableText` (`src/schema/helpers.ts`).
- Repositories live flat in `src/repositories/`, one file per table or table group, named after the table (`runtime-tasks.repository.ts`, `agents.repository.ts` for `agents` and its versions and shares). A new class goes into the `REPOSITORIES` list in `src/repositories/index.ts`.
- A repository is a stateless plain class that only reads and writes rows: no decorator and no NestJS import. It takes `Db` in the constructor and queries through `this.db.client`: the transaction a service opened with `db.transaction(...)`, otherwise the plain database. It never opens a transaction, takes no row locks (`FOR UPDATE`; the runtime's guarded `UPDATE` in `hold` is a write, not a lock), holds no domain logic and does not map rows into domain objects. A typed projection of columns is still a row; a grouping into a `Map`, a domain rename or a parse of a jsonb column is mapping and belongs to the service that calls the repository.
- One method per question: no second method that returns the same rows or answer under another name; column changes go through one `update(id, patch)`, not a setter per column.
- A row condition several repositories need (visibility, ownership, a status set) is one exported condition, never a copy per repository.
- A repository imports only drizzle, `Db`, the schema and `@overture-os/contracts`.
- Row types (`RuntimeTaskRow` and the like) are exported from here; packages above use them and declare none of their own.
- `src/db.module.ts` is the only NestJS file: `DbModule` builds `Db` and every class of `REPOSITORIES` with a factory provider and hands them what the constructor takes. Other packages inject a repository by its class.
- The server never applies migrations at start, it only checks that none are pending. Migrations are applied by `pnpm db:migrate`.

## Check your work

- `pnpm --filter @overture-os/db lint`
- `pnpm --filter @overture-os/db typecheck`
- `pnpm --filter @overture-os/db test`
- `pnpm --filter @overture-os/db test:e2e` — CI only, not run locally; creates and drops scratch databases on the server named by `DATABASE_URL`; point it only at a test server, never at the development database.

## More

- [Code system](../../docs/code-system/README.md): [repository-over-transaction.md](../../docs/code-system/patterns/repository-over-transaction.md)
- [ADR-0022](../../docs/adr/ADR-0022-one-database-and-nestjs-modules.md)
