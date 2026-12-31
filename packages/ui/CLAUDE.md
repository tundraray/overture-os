# packages/ui (`@overture-os/ui`)

The shared shell of Web and Desktop: the chat, the user's sections, the UI components and the texts. `apps/web` and `apps/desktop` depend on it; it depends on `client` and `contracts`.

## Rules here

- `src/` is folders in layers, lowest first: `translations`, `lib` (code without a visual element), `elements` (components that need neither the shell's services nor documents), `documents/block-editor`, `lib/shell` (the services, contexts and hooks of the shell), `documents`, `shared` (components that need the shell's services or documents), `question-form`, then the areas `features/account`, `library`, `chat`, `agents`, `training`, `apps`, `tracker`, `projects`, `search`, `notification-centre`, `archive`, `space`, `activities`, `shell`. The files in the root of `src/` stand above them all. A folder imports only the folders before it; what an area needs of a later one comes through `ShellServices.slots`. The lint rule `overture/folder-order` checks it, and its list in `.oxlintrc.json` is the order.
- A folder below `features` is imported through its `index.ts`, in one statement; the files of one folder import each other directly, never their own index. An area has no index: its files are imported directly.
- An `index.ts` names only what another folder or a root file uses, types with an inline `type`, and has no `'use client'`.
- A lazy screen is loaded with `import('...')` of its file. `documents/block-editor/index.ts` exports only types of `block-editor.ts`, which loads the Milkdown editor.
- Tests and their support (`src/testing/`, `src/testing.ts`, `src/test-support.tsx`, `src/test-setup.ts`) import files directly.

## Check your work

- `pnpm --filter @overture-os/ui lint`
- `pnpm --filter @overture-os/ui typecheck`
- `pnpm --filter @overture-os/ui test`
