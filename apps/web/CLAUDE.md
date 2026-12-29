# apps/web (`web`)

The web interface on Next.js: the chat shell with conversations and agents, the library, the user account, the admin panel and sign-in. Of our packages it depends on `@overture-os/ui`, `@overture-os/client`, `@overture-os/contracts` and `@overture-os/common`; nothing depends on it.

## Rules here

- This Next.js version differs from older ones: read `AGENTS.md` in this folder before writing Next code.
- All user-visible text goes to `src/i18n/translations/<lang>/<area>.json`, with the same key in every language. Components read it with `useTranslations`, dates and numbers with `useFormatter`. Lint rejects Cyrillic literals and the `'ru-RU'` locale in code.
- Where an icon already marks a kind or a state, no text label repeats it; the icon keeps an accessible name. Text stays only when it says what the icon cannot (a plugin's name, a count).
- Code outside React (stores, services) does not build text: it passes a message key with values, and the component that shows it translates.
- API access goes only through the single client `apiRequest` of `@overture-os/client`, which also sends a `FormData` body as it is, and a file's bytes through the three functions next to it there: `uploadFile`, the upload of a conversation file with its progress; `readFileBytes`, the read of a file's bytes, whole or up to a limit; and the download `downloadFile`, which reads through it. A component calls a function of its feature module in `src/features/<area>/`; the conversations API is `threadsApiClient` and the schedules API is `schedulesApi`, both of `@overture-os/client`. No other `fetch` or `XMLHttpRequest` to the API.
- The chat shell is shared with Desktop and lives in `packages/ui/src/features/`: the frame, the sidebar with the history, the header, the command palette, the shortcuts, the side panel with Overview, the archive, the notification centre, the tour (`shell`, `archive`, `notification-centre`, `search`) and the chat itself (`chat`, `agents`), with the feed cards, panel tabs and Overview widgets of schedules, tasks, apps and trainings (`schedules`, `tracker`, `apps`, `training`). Web mounts it whole by `features/shell/web-chat-shell.tsx`, which adds only what a browser tab has: the services with Web Push (`create-web-shell-services.ts`), the sidebar and theme cookies, the spare history entry of unsaved changes, `WebAppPlatform`. A change of the shell is made in `ui`, not here.
- The feed widgets and panel tabs are all in `ui`. From the app the shell gets a section's screen by its path (`features/shell/section-screens.tsx`, through the platform's `SectionScreen`) and the admin panel's sidebar (`WEB_SECTIONS` in `features/shell/web-sections.ts`). What an area renders of an area above it, such as the training block on a library page, comes as `ShellServices.slots`.
- Areas under `src/features/` import each other in one direction: `shell` composes every area; `space` → `apps`; `schedules`, `apps`, `tracker` and `admin` → `library` → `account` → `auth`. No area imports `shell`. What an area takes from the shell — the `ShellServices` and `ShellActions` types, contexts and hooks — comes from `@overture-os/ui` (`packages/ui/src/lib/shell/`); the chat's and the shell's stores without React come from `@overture-os/client`; shared UI lives in `src/components/`. `src/lib/`, `src/components/` and `src/hooks/` import an area only as `import type`. Lint (`no-restricted-imports` in `eslint.config.mjs`) enforces it; cross-area imports use the `@/` alias. The areas of `packages/ui/src/features/` have their own order in `packages/ui/.oxlintrc.json`.
- Inside the shell the conversations API client is taken from `useShellServices().apiClient`; the `threadsApiClient` singleton is imported by `createShellServices` of `@overture-os/ui` and by code outside the shell.
- The browser reads the data. The Next server does not call the API for data, it only forwards `/api` requests.
- Follow the design system in `docs/design-system/` (foundations and component specs); use its tokens, no ad-hoc colours or sizes.
- One density: control, row and text sizes come from the design system's foundations, with no local overrides; bounded contrast, no pure white and no pure black, in both themes.
- Log through `src/lib/logger.ts`.
- A UI piece or hook logic seen a second time (load error with retry, paged list, reload on a live event, form submit, pending button, confirm dialog) becomes one shared component or hook; a library primitive used in more than one place gets one wrapper in `src/components/ui/`.
- `src/components/`, `src/lib/` and `src/hooks/` know no feature: a feature's variant, error parsing or form rule lives in its feature.
- A value several screens see, or one that must reset with the shell (MCP connections, the month's spend, a one-time handoff between pages), is a store or field of `ShellServices`, never a module-level variable.
- Chat feed widgets: a content card (schedule, visualization, document) is compact in the feed and its full view opens as a side-panel tab; a light row (tool call, tool group, reasoning, search) is a collapsed row that expands inline; the sub-agents a call launched are one always-visible list block whose names open the agent's chat as a side-panel tab, and a finished agent there is a report handoff that opens the same tab; a notepad document is an artifact card; anything waiting for the user's decision sits above the composer with its actions and leaves a compact record in the feed. A new widget kind picks one of these three, ships all its views and gets its entry in the `FEED_WIDGETS` registry in `packages/ui/src/features/shell/shell-slots.tsx`, or, for a section's widget, in `WEB_SECTIONS`, both typed by `FeedWidgets` ([feed-widget.md](../../docs/code-system/patterns/feed-widget.md)); never a full widget inline in the feed, except the two `answer` tool-call kinds: the `present` report and the MCP App frame (inline at 120–480 px; «Открыть в панели» opens it as the `mcp_app` panel tab).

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
