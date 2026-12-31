# Overture OS

## Project status: PoC

Overture OS is a proof of concept, not a product in production.

- Prefer the shortest path to working code and an observable result.
- No backward compatibility, ever: one version of everything, in code and documents. Replace the old format, config, API or text outright and delete it; no compatibility layers, side-by-side versions, feature switches, deprecation periods, migrations of existing records or "replaced by" notes.
- Add no protective machinery the requirement does not ask for: retries, locks, leases, lockouts, pre-checks, re-checks of what the caller already guarantees, recovery states. When the owner drops a safeguard, delete it plainly; do not design a substitute.
- Trust the model and do not do its work in code: what it can judge from its context (whether to repeat, wait, continue, remember, report or stay silent) is one prompt line, not a check, a comparison, a state or a reminder. Code holds only what the model cannot know or grant: rights, isolation between users, the user's consent, and honest facts about what happened.
- An example given to explain an idea is an illustration, not scope. Check the design against it; do not build it as a requirement, built-in record, seed or test.
- Delete unused code in the change that leaves it without a caller: a replaced module, a dead branch, an orphaned helper or export, its tests and config. Nothing is kept "just in case".
- Production code holds nothing that exists only for tests: no injected clock, `fetch` or path, no parameter, method, field or export for a spec. Tests use the runner's own means (`vi.setSystemTime`, `vi.stubGlobal`, `vi.spyOn`); only the seams to paid or external services stay.

## Code rules

- KISS: the simplest code that does the job. No abstraction, option or layer until a second real use needs it.
- DRY: one place for each piece of logic and each value. The second copy of a block, condition, query, handler skeleton or UI piece is extracted at once into one shared function, component, decorator or predicate.
- One source for a shared shape, constant, value set or limit: the lowest package all its users import (`@overture-os/contracts` across the API boundary); the others import it and never restate it.
- Read once per operation: data read in a step or request is passed down, not read again.
- State travels in arguments and return values, not in mutable fields, module variables or side channels.
- Types carry invariants: a value always present in a case is required there (a discriminated union), so no caller guards or stubs an impossible state.
- English is the default language of the product and the only language of code and tests: identifiers, comments, literals, built-in rows, test data and test expectations. Russian lives only in the `ru` translation catalogue and in `docs/`.
- Rules, skills and model prompts (CLAUDE.md, `.claude/`, system prompts, tool descriptions) are written in English; only a quoted interface label keeps its language. Answer the user in the language they write in, and every prompt of a product agent leads to the same: `LANGUAGE_RULE` in `packages/agents` adds it to each agent call.
- A comment or test name says what this code does, in plain words, and nothing else. It never refers to a requirement, a document or a decision: no document names or paths, no codes (AC-, KD-, FR-, DC-, UC-, MC-, INT-, ADR and the like), no feature names as a source, no history («as decided», «was»). A test file has no header that maps tests to criteria.
- Simple, readable code first: clear names, small functions and files with one job each, straight control flow. Clever code loses to obvious code.
- Describe the architecture: layers, package boundaries and dependency direction are written down (Design Docs, ADRs, `docs/code-system/`) and kept in step with the code.
- Review red flags for simplicity — each needs a reason or goes:
  - a class, method or function that only forwards a call (a facade, a service method over one repository call, an interface with one implementation): the caller calls the layer below;
  - an option, parameter or flag that has one value or one caller; a boolean or `variant` argument that switches what a function or component does: expose the variants instead;
  - a parameter, token, optional dependency or exported split that only tests use;
  - a helper or file used once whose few lines belong next to their caller;
  - a `try/catch` that swallows an error or returns a default, a fallback the requirement does not ask for;
  - nesting deeper than three levels, or code written for a future need.

## Reuse before new

Applies to requirements, PRDs, designs, plans and code.

- Start from `docs/code-system/README.md` and its patterns. Outside the catalogue, solve a problem the way the codebase and the ecosystem already do.
- Before proposing a new table, entity kind, service, mechanism, flag or contract field, find what already does the job and extend it with the smallest change. Cover the common case and name the uncovered one instead of adding machinery for every case.
- One concept, one mechanism: no parallel variants of an entity and no second way to do the same job (access, versioning, deletion, lookup, launch, error mapping, notification, settings source). Other code relates to or extends the one that exists.
- Each new thing that remains carries one line in its document: which existing thing was tried and why it does not fit. No line, no new thing. An approach becomes a pattern in `docs/code-system/patterns/` when a second feature takes it, not before.
- A question to the owner whose options all assume a new entity is a defect: do the reuse pass first and ask only about what is left.

## Backend structure

- One database, one place for it: `packages/db` holds the schema and every repository. No table query or other database call (notify, listen) lives anywhere else.
- A repository only reads and writes rows in the caller's transaction. A service holds the logic of an operation, opens the transaction and maps rows into domain objects.
- Everything that belongs to a domain (its tools, rules, budgets, prompts, services) lives in that domain's folder in every package, such as `training/`; other folders call into it and hold none of its code.
- Services are NestJS `@Injectable` classes. Repositories are plain classes that take `Db` in the constructor; `DbModule` builds them. Everything is wired by NestJS modules; no hand-written composition functions, dependency bags or factory closures built in a constructor.
- Pure rules and data stay plain functions and values; do not turn them into providers.
- `packages/common`, `packages/contracts` and `packages/code-runner` stay free of NestJS.
- Settings and limits an administrator may tune live in the database and the admin panel. The environment holds only infrastructure (connection, pool) and is read only by `apps/api`; no new environment variables and no JSON config files.

Each app and package has its own `CLAUDE.md` with the rules local to it.

## Tests

- E2E suites migrate the database in `DATABASE_URL` as soon as their config loads, even for a listing: point them at a test database, never the development one.
- Few tests, on what is critical: security and rights checks, isolation between users, data integrity, money and limits, restarts and concurrency, and the main path of each feature. Tests are a cost: before adding one, check that no existing test already catches the same defect.
- No tests for trivial code, library behaviour, or the same behaviour at several levels: one test at the lowest level that catches the defect.
- When code is deleted or replaced, delete its tests with it.
- Before writing a test, answer: which concrete defect does it catch, which acceptance criterion or risk does it trace to, and would it fail if the code under it were wrong? No answer, no test.
- A rule that holds for any input (saving and reading back changes nothing, cut pieces join into the whole, a parser never throws) gets one property test with `fast-check` instead of rows of examples. An input that once broke it stays as a named example.
- Junk tests to avoid: asserting a constant, an enum's members or a type's shape; asserting what a mock returns or how often it was called as the outcome; an expected value computed by the code under test; a whole-object snapshot; a test with no assertion, or skipped; one test per case where rows of one table do.

- During a build run static checks and only the unit tests the change touched. Full suites run before a merge or on request.
- E2E and integration suites are not run locally: CI runs them on the pull request. Say once what was not run.
- E2E and integration tests are written after the feature is built and checked in a real browser; not during build phases, no skeletons up front.
- An existing E2E or integration spec the change breaks (a renamed code, a removed field, a deleted setting) is found by searching the test folders and updated in the same build phase; CI must not be the first to find it.
- One heavy command at a time (test suite, build, typecheck or lint across packages, knip), subagents included.

## Documents

- Clean repository: everything committed is our own work or used under a licence that allows it. Other products are studied outside the repository; only our own description of their behaviour enters it. PRDs, designs, plans, code, prompts and tool descriptions are written from that description by agents that do not open the studied source, copy no code, text, prompt, structure or asset from it, and do not name it. Third-party code, fonts, icons and other assets enter only as a declared dependency or under a permissive licence with its notice kept.
- Size the chain to the change: a change with no new table, column, right, contract or screen goes plan → code → one review; PRD, UXRD and Design Doc are for changes that add one of those.
- Reworking how an existing screen looks needs no UXRD: while the owner iterates, code goes first and only the touched story is kept current; PRD, UXRD and Design Doc are brought to the current state once, when the feature's look settles.
- The interface catalogue and its rules live in `apps/storybook`; `docs/design-system/` is not recreated, whatever a plugin or an agent proposes.
- A UXRD element row links the story file of its component.
- A change of a component's look updates its story in the same change.
- Keep documents and review rounds to what blocks building. Do not propagate "affected decisions" marks into neighbouring documents, and do not spend fix rounds on recommended-level findings.
- Write in Russian for a reader with no preparation; technical terms and code stay English. Diagrams carry the explanation: how it works now and where the change plugs in.
- The body holds only what is built and how it works: no decision history, rejected options or repeats.
- A document describes only the current state: on a change, rewrite every mention to the new state and delete the old text. No deprecated descriptions, "was/now" pairs, "previously", "replaced by", "renamed from" or stale names; the change itself is recorded only in Update History.
- For a non-trivial screen or configuration model, look at how comparable products solve it and state how many items each dimension must hold, before the first proposal.
- `docs/code-system/` is a short set of rules and patterns on how to write code, readable in ten minutes. A feature does not edit it: it changes only when the way of writing code changes. No feature names, lists of users, file inventories or document codes; one path as the example a pattern needs.
- Files under `docs/` are edited only by the agent type that owns the document; other agents hand it the exact change.

## Logging

- Logging goes through our logger wrapper in `packages/common`, never through Sentry or `console` directly; the wrapper writes every record to both.
- Log as much as possible: every step of an agent, workflow and background task, with identifiers (session, agent, run, user, tool call, model), inputs, outcomes, durations and full error details.
- Never log secrets: credentials, tokens, API keys.
- Call the logger where the event happens. No helper (`logged`, `logOutcome`, ...) that wraps or forwards to the logger; a pure function may build fields shared by several records.
- No loop that only logs: a batch is one record with an array field (`accepted: [...]`). A record inside a loop is for work the loop itself does.
- One event, one record: what a route, step or tool runner already logs is not logged again, and fields a child logger already carries are not passed again.
- An expected refusal (not found, forbidden, invalid input) is logged as refused, not as a failure or a warning.

Project context (problem, users, constraints, conventions): `.claude/skills/project-context/SKILL.md`.
