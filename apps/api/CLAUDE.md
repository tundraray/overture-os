# apps/api (`api`)

The HTTP API on NestJS and the composition point of the backend: `AppModule` wires `DbModule`, `RuntimeModule`, `AgentsModule` and the application's own modules (sign-in, access, library, audit, chat, training). `apps/web` calls it through `/api/...`; no package imports it.

## Rules here

- One NestJS module per area, one directory per module under `src/`.
- The folders of `src/` are layers: a folder imports only the ones before it in the list of `overture/folder-order` in `.oxlintrc.json`, through their `index.ts` (from a nested layer its parent is `../index`); files of one folder import each other directly, never their own index. `cli/` and the files in the root of `src/` stand above them all.
- An `index.ts` names only what another folder or a root file uses, with an inline `type` only for a name every importer uses as a type: a class injected through a constructor stays a value, or Nest loses its metadata. Specs, `test/`, `src/cli/` and `src/instrument.ts` import files directly.
- `sideEffects` in `package.json` names the entry files, so a CLI bundle leaves out the modules of an index it does not use; a new file that acts on import is added there.
- Controllers are thin: take the owner from `req.user`, validate the body with a zod schema from `@overture-os/contracts`, call one service, return its result. No rules and no queries in a controller.
- A step every route repeats (taking the owner, an id that must exist, an admin-change audit record) is one decorator, pipe or service method, not code per route.
- Errors: every code's status and message live in `API_ERRORS` (`src/common/api-error.ts`); a service throws `httpError(code)`, and a controller that calls the agents or runtime packages marks itself `@PackageErrors(notFoundCode)`. There is no other mapping of package errors to HTTP. An area's `*.errors.ts` holds only builders whose body has more fields.
- Route logging: `RouteLoggingInterceptor` writes the record of every route; a route adds request fields with `@RouteRequest` (on every record, read through `validFields`, never throwing) and outcome fields with `@RouteOutcome` (on success only); an `@Sse()` route and a `@NoRouteLog()` route (`GET /health`) write none.
- `SessionGuard` covers the whole API. A route is public only by an explicit mark; another user's object answers exactly like a missing one.
- Deleting a chat marks only the chat and its nested agent conversations; records created in it (agents, skills and the like) are not touched.
- A text the API writes in the user's language lives in `src/i18n/en.ts` and `src/i18n/ru.ts`; code reads `TEXTS[language]`.
- A port declared by a package (`AccessGate`, `AccessAudit`, `RecordLibrary`) is bound here to the app's service with `useExisting`.
- Packages get their settings from their `forRootAsync` factory, filled here.
- CLI entry points live in `src/cli/` and are run through the `package.json` scripts.
- Sentry is imported here only for wiring (`src/instrument.ts`, `src/logging/`); code logs through the `LOGGER` token. No `@mastra/*` imports (lint).
- A workspace package is imported only through its entry `.` (or `./testing` in tests).

## Check your work

- `pnpm --filter api lint`
- `pnpm --filter api typecheck`
- `pnpm --filter api test`
- `pnpm --filter api build`
- `pnpm --filter api test:e2e` and `test:verify` — CI only, not run locally; these configs migrate the database in `DATABASE_URL` as soon as they load; point them only at a test database.
- A module that implements a port for `AgentsModule` does not import it: the routes that need the services of `agents` live in a second module (`AccessModule` and `AccessAdminModule`).
- A group of settings an administrator edits is one key of the `settings` table: its schema in `packages/contracts/src/settings.ts`, its default row in a migration. It is written only through `SettingsService` and read again at every use, with no cache.
- A secret an administrator enters is never returned: the answer only says that it is set, a save without the field keeps the stored one, and the code that receives or reads it calls `rememberSecret`.

## More

- [Code system](../../docs/code-system/README.md): [auth-boundary.md](../../docs/code-system/patterns/auth-boundary.md), [due-row-pass.md](../../docs/code-system/patterns/due-row-pass.md), [tool-declaration.md](../../docs/code-system/patterns/tool-declaration.md)
