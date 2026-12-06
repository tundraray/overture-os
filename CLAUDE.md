# Overture OS

## Project status: PoC

Overture OS is a proof of concept, not a product in production.

- Prefer the shortest path to working code and an observable result.
- No backward compatibility, ever. There is exactly one version of everything, in code and in documents. Replace old formats, configs, APIs, versions and document text outright and delete the old. No compatibility layers, side-by-side versions, feature switches, deprecation periods, migrations of existing records or "replaced by" notes.
- Add no protective machinery the requirement does not ask for: retries, locks, leases, lockouts, pre-checks, recovery states. When the owner drops a safeguard, delete it plainly; do not design a substitute.
- An example given to explain an idea is an illustration, not scope. Check the design against it; do not build it as a requirement, built-in record, seed or test.
- Delete unused code. When a change leaves old code without a caller — a replaced module, a dead branch, an orphaned helper, its tests and config — remove it in the same change. Nothing is kept "just in case".

## Code rules

- KISS: the simplest code that does the job. No abstraction, option or layer until a second real use needs it.
- DRY: one place for each piece of logic and each value.
- English is the default language of the product and the only language of code and tests: identifiers, comments, literals, built-in rows, test data and test expectations. Russian lives only in the `ru` translation catalogue and in `docs/`.
- Simple, readable code first: clear names, small functions, straight control flow. Clever code loses to obvious code.
- Describe the architecture: layers, package boundaries and dependency direction are written down (Design Docs, ADRs, `docs/code-system/`) and kept in step with the code.
- Review red flags for simplicity — each needs a reason or goes:
  - a wrapper, interface or base class that only forwards to one implementation;
  - an option, parameter or flag that has one value or one caller, or a boolean argument that switches what a function does;
  - a helper or file used once whose few lines belong next to their caller;
  - a `try/catch` that swallows an error or returns a default, a fallback the requirement does not ask for;
  - nesting deeper than three levels, or code written for a future need.

## Reuse before new

Applies to requirements, PRDs, designs, plans and code.

- Start from `docs/code-system/README.md` and its patterns. Outside the catalogue, solve a problem the way the codebase and the ecosystem already do.
- Before proposing a new table, entity kind, service, mechanism, flag or contract field, find what already does the job and extend it with the smallest change. Cover the common case and name the uncovered one instead of adding machinery for every case.
- One entity per concept: no parallel variants of one thing, no second versioning, access or lookup mechanism. Other entities relate to the one that exists.
- Each new thing that remains carries one line in its document: which existing thing was tried and why it does not fit. No line, no new thing. A new pattern goes into `docs/code-system/patterns/` in the same change.
- A question to the owner whose options all assume a new entity is a defect: do the reuse pass first and ask only about what is left.

## Backend structure

- One database, one place for it: `packages/db` holds the schema and every repository. No table query lives anywhere else.
- A repository only reads and writes rows in the caller's transaction. A service holds the logic of an operation, opens the transaction and maps rows into domain objects.
- Everything that belongs to a domain lives in that domain's folder, in every package: its tools, rules, budgets, prompts and services. Training, for example, lives in `training/` in `packages/agents` and in `apps/api`. Other folders call into the domain; they do not hold its code.
- Services are NestJS `@Injectable` classes. Repositories are plain classes that take `Db` in the constructor; `DbModule` builds them. Everything is wired by modules in `apps/api`, `packages/db`, `packages/runtime` and `packages/agents`; no hand-written composition functions.
- Pure rules and data stay plain functions and values; do not turn them into providers.
- `packages/common`, `packages/contracts` and `packages/code-runner` stay free of NestJS.
- Settings live in the database and the admin panel. No new environment variables and no JSON config files; only `apps/api` reads the environment.

Each app and package has its own `CLAUDE.md` with the rules local to it.

## Tests

- E2E and verify suites migrate the database named by `DATABASE_URL` as soon as their config loads, even for a listing. Point them at a test database before any such command; never at the development database.
- Few tests, on what is critical: security and rights checks, isolation between users, data integrity, money and limits, restarts and concurrency, and the main path of each feature.
- Many tests are a cost, not a virtue: they mostly duplicate each other and only add run time. Before adding a test, check that no existing test already catches the same defect.
- No tests for trivial code, library behaviour, or the same behaviour at several levels. One test at the lowest level that catches the defect.
- When code is deleted or replaced, delete its tests with it.
- Before writing a test, answer: which concrete defect does it catch, which acceptance criterion or risk does it trace to, and would it fail if the code under it were wrong? No answer, no test.
- Junk tests to avoid: asserting a constant, an enum's members or a type's shape; asserting what a mock returns or how often it was called as the outcome; an expected value computed by the code under test; a whole-object snapshot; a test with no assertion, or skipped; one test per case where rows of one table do.

- During a build run static checks and only the unit tests the change touched. Full suites run before a merge or on request.
- E2E, integration and verify suites are not run locally: CI runs them on the pull request. Say once what was not run.
- E2E and integration tests are written after the feature is built and checked in a real browser; not during build phases, no skeletons up front.
- An existing E2E or integration spec that the change breaks (a renamed code, a removed field, a deleted setting) is updated in the same build phase as the code, found by searching the test folders for what was removed or renamed; CI must not be the first to find it.
- One heavy command at a time (test suite, build, typecheck or lint across packages, knip), subagents included.

## Documents

- Clean repository: everything committed is our own work or used under a licence that allows it. Studying other products and their code happens outside the repository; its result enters only as our own description of behaviour. PRDs, designs, plans, code, prompts and tool descriptions are written from that description by agents that do not open the studied source, hold no code, text, prompt, structure or asset copied from another product, and do not name it. Third-party code, fonts, icons and other assets enter only as a declared dependency or under a permissive licence with its notice kept.
- Size the chain to the change: a change with no new table, column, right, contract or screen goes plan → code → one review; PRD, UXRD and Design Doc are for changes that add one of those.
- Keep documents and review rounds to what blocks building. Do not propagate "affected decisions" marks into neighbouring documents, and do not spend fix rounds on recommended-level findings.
- Write in Russian for a reader with no preparation; technical terms and code stay English. Diagrams carry the explanation: how it works now and where the change plugs in.
- The body holds only what is built and how it works: no decision history, rejected options or repeats.
- A document describes only the current state. When something changes, rewrite every mention of it to the new state, and delete the old text. Leave no deprecated descriptions, no "was/now" or "было/стало" pairs, no "previously", "replaced by" or "renamed from", and no stale names. The change itself is recorded only in Update History.
- For a non-trivial screen or configuration model, look at how comparable products solve it and state how many items each dimension must hold, before the first proposal.
- `docs/code-system/` records patterns and approaches, not the file tree: no file inventories or per-folder file lists. A path appears only as the one example a pattern needs.
- Files under `docs/` are edited only by the agent type that owns the document; other agents hand it the exact change.

## Logging

- Logging goes through our own logger wrapper, never through Sentry or `console` directly. The wrapper writes every record to both Sentry and the console.
- The wrapper lives in the shared package `packages/common`, used by both `apps/api` (NestJS) and `apps/web` (Next.js) and by every other package. `packages/common` depends on no other workspace package.
- Log as much as possible: every step of an agent, workflow and background task, with identifiers (session, agent, run, user, tool call, model), inputs, outcomes, durations and full error details.
- Never log secrets: credentials, tokens, API keys.
- Call the logger where the event happens: `this.logger.info('document change', { ... })`. Do not write a helper (`logged`, `logOutcome`, `logChange`, ...) that only forwards its argument to the logger. When several calls log the same fields, a pure function may build those fields; the logger is still called at the place itself.

Project context (problem, users, constraints, conventions): `.claude/skills/project-context/SKILL.md`.
