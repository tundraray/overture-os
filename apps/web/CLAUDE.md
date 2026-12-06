# apps/web (`web`)

The web interface on Next.js: the chat shell with conversations and agents, the library, the employee account, the admin panel and sign-in. It depends only on `@overture-os/contracts` and `@overture-os/common`; nothing depends on it.

## Rules here

- This Next.js version differs from older ones: read `AGENTS.md` in this folder before writing Next code.
- All user-visible text goes to `src/i18n/translations/<lang>/<area>.json`, with the same key in every language. Components read it with `useTranslations`, dates and numbers with `useFormatter`. Lint rejects Cyrillic literals and the `'ru-RU'` locale in code.
- English is the default interface language. Tests render and assert English text; Russian stays a language the employee can choose, and lives only in the `ru` catalogue.
- Where an icon already marks a kind or a state, no text label repeats it; the icon keeps an accessible name. Text stays only when it says what the icon cannot (a plugin's name, a count).
- Code outside React (stores, services) does not build text: it passes a message key with values, and the component that shows it translates.
- API access goes only through the single client `apiRequest` in `src/lib/api/`, which also sends a `FormData` body as it is, and a file's bytes through the three functions next to it: `uploadFile`, the upload of a conversation file with its progress; `readFileBytes`, the read of a file's bytes, whole or up to a limit; and the download `downloadFile`, which reads through it. A component calls a function of its feature module in `src/features/<area>/`; the schedules API sits in `src/lib/api/schedules-api.ts`, since chat's rule field and the library read it below the schedules area. No other `fetch` or `XMLHttpRequest` to the API.
- Areas under `src/features/` import each other in one direction: `shell` composes every area; `training`, `schedules`, `tracker` and `search` → `chat` → `library` → `account` → `auth`; `archive` → `search`; `agents` and `notification-centre` → `chat`; `admin` → `library`. No area imports `shell`. What an area takes from the shell — the `ShellServices` and `ShellActions` types, contexts and hooks, the shell's stores — lives in `src/lib/shell/`; shared UI lives in `src/components/`. What an area renders of an area above it — the feed widgets, the trainer's footer and test-run start in the composer, the training block of an agent's page — is a slot of `ShellServices.slots` (`src/lib/shell/shell-slots.ts`), filled by the shell in `features/shell/shell-slots.tsx`; the slot's type is the owner's component. `src/lib/`, `src/components/` and `src/hooks/` import an area only as `import type`. Lint (`no-restricted-imports` in `eslint.config.mjs`) enforces it; cross-area imports use the `@/` alias.
- The conversations API client is taken from `useShellServices().apiClient`; only `createShellServices` imports the `threadsApiClient` singleton.
- Request and response types and schemas come from `@overture-os/contracts`; do not redeclare them here.
- The browser reads the data. The Next server does not call the API for data, it only forwards `/api` requests.
- Follow the design system in `docs/design-system/` (foundations and component specs); use its tokens, no ad-hoc colours or sizes.
- One density: control, row and text sizes come from the design system's foundations, with no local overrides; bounded contrast, no pure white and no pure black, in both themes.
- Log through `src/lib/logger.ts`, never `console` or Sentry directly. Call it where the event happens; no helper that only forwards to it — a pure function may build fields shared by several records.
- A value several screens see, or one that must reset with the shell (MCP connections, the month's spend, a one-time handoff between pages), is a store or field of `ShellServices`, never a module-level variable.
- Chat feed widgets: a content card (plan, report, schedule, offer, visualization, document) is compact in the feed and its full view opens as a side-panel tab; a light row (tool call, tool group, reasoning, search, sub-agent run) is a collapsed row that expands inline; anything waiting for the employee's decision sits above the composer with its actions and leaves a compact record in the feed. A new widget kind picks one of these three, ships all its views and gets its entry in the `FEED_WIDGETS` registry in `features/shell/shell-slots.tsx`, typed by chat's `FeedWidgets` ([feed-widget.md](../../docs/code-system/patterns/feed-widget.md)); never a full widget inline in the feed.

## Check your work

- `pnpm --filter web lint`
- `pnpm --filter web typecheck`
- `pnpm --filter web test`
- `pnpm --filter web build`

## More

- [docs/code-system/packages/web.md](../../docs/code-system/packages/web.md)
- [interface-text.md](../../docs/code-system/patterns/interface-text.md), [web-api-client.md](../../docs/code-system/patterns/web-api-client.md), [shell-route.md](../../docs/code-system/patterns/shell-route.md), [feed-widget.md](../../docs/code-system/patterns/feed-widget.md)
- [docs/design-system/README.md](../../docs/design-system/README.md)
