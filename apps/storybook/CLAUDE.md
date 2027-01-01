# apps/storybook (`@overture-os/storybook`)

The live catalogue of the interface: every component, card and screen of `packages/ui` and `apps/web` on made-up data, with the rules for using it beside the example. Nothing depends on this app, and the product's code gets no parameter, export or branch for a story.

## A story file

- One file per component: `src/<area>/<component>.stories.tsx`. The folder follows the code; the place in the tree is the `title` of `preview.meta`, by what the reader looks for: `Components/<kind>/<Name>` for a basic element any screen may use, `Blocks/<part of the product>/<Name>` for a piece of one part of the product, `Screens/<Section>` for a whole page filled with data (`src/screens/`), `Rules/<Name>` for a rule of the whole interface (`src/pages/`). A new story takes an existing group; the order of the groups is in `.storybook/main.ts`.
- The format is `import preview from '#.storybook/preview'`, then `preview.meta({...})` and `meta.story({...})`; no default export.
- Files of `apps/web/src` are imported through `@/`, files of `packages/ui/src` through `@ui/`.
- Each state the component has is a story: loading, empty, error, disabled, long text, narrow screen (`globals: { viewport: { value: 'mobile2' } }`).
- A part a file does not export is shown through its parent.
- Everything is in English. Russian comes only from the `ru` catalogue, by the language switch.
- A `play` works in every language: it finds a control by a stable attribute or by its name from the catalogue, `text('library.share.save')`, read inside the `play`; only a name that is data of the story is written as it stands.

## Words

- `parameters.docs.description.component` holds the rules the eye cannot see: when to use the component and when not, rules of its text, keyboard, focus, what is announced. Without it the Docs page shows the JSDoc of `component`.
- Anatomy, sizes and look are not retold: the story shows them. A rule of the whole interface stands on its page in `src/pages/`, not in a story.
- The story follows the code. A changed look or rule changes its story in the same change.

## Environments

Theme, mode, language, tooltips and toasts are around every story. The rest is chosen from the smallest that works:

| The component needs                                                   | Use                                                                                                                                               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| nothing                                                               | the component itself                                                                                                                              |
| the shell's services                                                  | `ShellServicesProvider` of `@ui/testing/shell-services` as a decorator                                                                            |
| the shell's actions, the conversation list or the sidebar's state     | `InShell`, with `path` for a part that reads the address                                                                                          |
| the open conversation, such as a tab of the side panel                | `InConversation`                                                                                                                                  |
| to be a message, a call or a card in the feed, or the message field   | `Conversation`; without `threadId` it is a new chat                                                                                               |
| to wait for an answer above the message field                         | `WaitingCards`                                                                                                                                    |
| the page's header, the whole screen of a section, the open side panel | `WebShell` with `path`, and `tab` for the panel                                                                                                   |
| the folders or the CLIs of a computer                                 | `Platform` around any of them but `WebShell`, which is a browser, with `projectsOnComputer()` or `cliOnComputer(state)` of `@ui/testing/computer` |

They are in `src/environments.tsx` and all but `ShellServicesProvider` load the signed-in user; around a component without them, `SignedIn` loads the user before it shows what is inside, and `LibraryRead` the names of the library's records. `Conversation` and `WebShell` take `layout: 'fullscreen'`.

## Data

- `src/handlers.ts` answers what the shell reads on every mount. A story adds or replaces answers in `beforeEach: ({ msw }) => { msw.use(...) }`: `conversationHandlers(view)` for a conversation, `signedIn({ isAdmin: true })` for the panel. `parameters.msw` does nothing here. A file whose stories differ only in answers spreads `...reads(view)` or `...uses(...handlers)` instead of writing `beforeEach`; `usesAfter(setUp, ...handlers)` also prepares what the browser keeps.
- Records come from `@overture-os/contracts/testing`, `@overture-os/client/testing` and `@/test/fixtures`; the conversation list from `threadListHandler` of `@/test/web-handlers`, a refusal from `apiError` of `@/test/api-error`, a load that never ends from `delay('infinite')` of `msw`. They are not copied into a story.
- What two areas share is in `src/testing/`: `people.ts`, `library-choices.ts`, `turns.ts` (the messages, steps and calls of a feed), `documents.ts`, `panel-tab.tsx` (the body of a tab), `hours-ago.ts`, `conversation-list.ts` (a row of the list, the panel left open) and `play.ts` (`text`, `startingWith`, `find`, `press`, `pressButton` for a `play`). What one area uses stays in its folder.
- Every file of `src/screens/` shows the same made-up company from `screens/data.ts`: its people, chats, projects, agents and tasks stand on every screen, and `inCompany(...)` answers for them. What the feeds of its conversations hold is in `conversations.ts`, the admin panel in `admin-data.ts`; a screen adds to them and keeps no data of its own.
- `@ui/test-support`, `@overture-os/ui/testing`, and `@/test/msw-server` are for tests only: they load Vitest, Testing Library or `msw/node`.
- A request without an answer is a warning with its address in the console and a 404 for the screen: a finished story has none.
- Stories of one Docs page share the answers and the page. Where the answers differ, and for `Conversation` and `WebShell`, every story but the first has `tags: ['!autodocs']`. The first is always shown: a dialog open on load, or a whole screen, stands in a frame of its own by `docs: { story: { inline: false, height } }`.
- The live stream opens and stays silent: a story shows a moment. Links and navigation only write to the Actions panel; a link still calls its `onNavigate`, so the question before leaving shows.

## Check your work

- `pnpm storybook` from the root starts the catalogue at http://localhost:4400. Restart it after a change of `tsconfig.json` or `.storybook/main.ts`, which also holds the order of the pages.
- `pnpm --filter @overture-os/storybook lint`
- `pnpm --filter @overture-os/storybook typecheck`
