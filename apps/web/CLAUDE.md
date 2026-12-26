# apps/web (`web`)

The web interface on Next.js: the chat shell with conversations and agents, the library, the user account, the admin panel and sign-in. It depends only on `@overture-os/contracts` and `@overture-os/common`; nothing depends on it.

## Rules here

- This Next.js version differs from older ones: read `AGENTS.md` in this folder before writing Next code.
- All user-visible text goes to `src/i18n/translations/<lang>/<area>.json`, with the same key in every language. Components read it with `useTranslations`, dates and numbers with `useFormatter`. Lint rejects Cyrillic literals and the `'ru-RU'` locale in code.
- Where an icon already marks a kind or a state, no text label repeats it; the icon keeps an accessible name. Text stays only when it says what the icon cannot (a plugin's name, a count).
- Code outside React (stores, services) does not build text: it passes a message key with values, and the component that shows it translates.
- API access goes only through the single client `apiRequest` in `src/lib/api/`, which also sends a `FormData` body as it is, and a file's bytes through the three functions next to it: `uploadFile`, the upload of a conversation file with its progress; `readFileBytes`, the read of a file's bytes, whole or up to a limit; and the download `downloadFile`, which reads through it. A component calls a function of its feature module in `src/features/<area>/`; the schedules API sits in `src/lib/api/schedules-api.ts`, since chat's rule field and the library read it below the schedules area. No other `fetch` or `XMLHttpRequest` to the API.
- Areas under `src/features/` import each other in one direction: `shell` composes every area; `training`, `schedules`, `apps`, `tracker` and `search` → `chat` → `library` → `account` → `auth`; `archive` → `search`; `space` → `apps` and `chat`; `agents` and `notification-centre` → `chat`; `admin` → `library`. No area imports `shell`. What an area takes from the shell — the `ShellServices` and `ShellActions` types, contexts and hooks, the shell's stores — lives in `src/lib/shell/`; shared UI lives in `src/components/`. What an area renders of an area above it — the feed widgets, the trainer's footer, the training block of an agent's record page — is a slot of `ShellServices.slots` (`src/lib/shell/shell-slots.ts`), filled by the shell in `features/shell/shell-slots.tsx`; the slot's type is the owner's component. `src/lib/`, `src/components/` and `src/hooks/` import an area only as `import type`. Lint (`no-restricted-imports` in `eslint.config.mjs`) enforces it; cross-area imports use the `@/` alias.
- The conversations API client is taken from `useShellServices().apiClient`; only `createShellServices` imports the `threadsApiClient` singleton.
- The browser reads the data. The Next server does not call the API for data, it only forwards `/api` requests.
- Follow the design system in `docs/design-system/` (foundations and component specs); use its tokens, no ad-hoc colours or sizes.
- One density: control, row and text sizes come from the design system's foundations, with no local overrides; bounded contrast, no pure white and no pure black, in both themes.
- Log through `src/lib/logger.ts`.
- A UI piece or hook logic seen a second time (load error with retry, paged list, reload on a live event, form submit, pending button, confirm dialog) becomes one shared component or hook; a library primitive used in more than one place gets one wrapper in `src/components/ui/`.
- `src/components/`, `src/lib/` and `src/hooks/` know no feature: a feature's variant, error parsing or form rule lives in its feature.
- A value several screens see, or one that must reset with the shell (MCP connections, the month's spend, a one-time handoff between pages), is a store or field of `ShellServices`, never a module-level variable.
- Chat feed widgets: a content card (schedule, visualization, document) is compact in the feed and its full view opens as a side-panel tab; a light row (tool call, tool group, reasoning, search) is a collapsed row that expands inline; the sub-agents a call launched are one always-visible list block whose names open the agent's chat as a side-panel tab, and a finished agent there is a report handoff that opens the same tab; a notepad document is an artifact card; anything waiting for the user's decision sits above the composer with its actions and leaves a compact record in the feed. A new widget kind picks one of these three, ships all its views and gets its entry in the `FEED_WIDGETS` registry in `features/shell/shell-slots.tsx`, typed by chat's `FeedWidgets` ([feed-widget.md](../../docs/code-system/patterns/feed-widget.md)); never a full widget inline in the feed, except the two `answer` tool-call kinds: the `present` report and the MCP App frame (inline at 120–480 px; «Открыть в панели» opens it as the `mcp_app` panel tab).

- The chat follows assistant-ui's model and is built on its documented primitives, the `ExternalStore` runtime and its message-part model; no `INTERNAL`, `unstable_` or undocumented imports. Its packages are pinned to exact versions (no `^`) and upgraded only as a separate change of their own; an Elements component is copied in as our source.
- A UI piece of the chat or its side panel (list, status, plan, file, badge, collapsible) starts from an assistant-ui component or Elements component; our own component only where none fits, with one line why.

## Check your work

- `pnpm --filter web lint`
- `pnpm --filter web typecheck`
- `pnpm --filter web test`
- `pnpm --filter web build`

## More

- [docs/code-system/packages/web.md](../../docs/code-system/packages/web.md)
- [interface-text.md](../../docs/code-system/patterns/interface-text.md), [web-api-client.md](../../docs/code-system/patterns/web-api-client.md), [shell-route.md](../../docs/code-system/patterns/shell-route.md), [feed-widget.md](../../docs/code-system/patterns/feed-widget.md)
- [docs/design-system/README.md](../../docs/design-system/README.md)
