import { describe, expect, it } from 'vitest';

import { uiMessages } from '../../../translations';
import {
  commandKey,
  filterGroups,
  paletteGroups,
  type PaletteCommand,
  type PaletteContext,
} from './palette-commands';

/** The names a command shows: the catalogue's palette commands; views and pages by their key, enough to filter. */
const namesFrom =
  (catalogue: typeof uiMessages.en.shell) =>
  (command: PaletteCommand): string =>
    command.kind === 'view' ||
    command.kind === 'go' ||
    command.kind === 'setting'
      ? commandKey(command)
      : catalogue.palette.commands[command.kind];

const shape = (groups: ReturnType<typeof paletteGroups>) =>
  groups.map((group) => [group.id, group.commands.map(commandKey)]);

const IN_CONVERSATION: PaletteContext = {
  thread: {
    id: 'thread-1',
    pinned: false,
    archived: false,
    compactable: false,
    assistant: false,
  },
  panel: { open: false, views: ['schema', 'files'], hasClosedTab: false },
  sidebarOpen: true,
  admin: false,
};

// AC-10.5, AC-10.6: the palette's groups follow where it was opened. Red when a user sees the admin sections,
// the conversation's commands stand without a conversation, or an archived one offers pin and section.
describe('paletteGroups — the commands of where the palette was opened', () => {
  it.each<{
    readonly name: string;
    readonly context: PaletteContext;
    readonly present: string[];
    readonly absent: string[];
  }>([
    {
      name: 'a conversation in the date groups',
      context: IN_CONVERSATION,
      present: ['pin', 'archive', 'open-panel', 'view:schema', 'view:files'],
      absent: ['compact', 'go:admin:users', 'setting:signIn'],
    },
    {
      name: 'a pinned conversation, the panel open with a closed tab, the list collapsed',
      context: {
        ...IN_CONVERSATION,
        thread: {
          id: 'thread-1',
          pinned: true,
          archived: false,
          compactable: false,
          assistant: false,
        },
        panel: { open: true, views: ['schema'], hasClosedTab: true },
        sidebarOpen: false,
      },
      present: ['unpin', 'expand-list', 'hide-panel', 'reopen-tab'],
      absent: ['pin', 'collapse-list', 'open-panel', 'view:files'],
    },
    {
      // context-compaction AC-07.1, AC-07.2: red when "Compact context" stands without `compactable`.
      name: 'a conversation the view calls compactable offers "Compact context"',
      context: {
        ...IN_CONVERSATION,
        thread: {
          id: 'thread-1',
          pinned: false,
          archived: false,
          compactable: true,
          assistant: false,
        },
      },
      present: ['compact'],
      absent: [],
    },
    {
      name: 'an archived conversation: no pin and no section',
      context: {
        ...IN_CONVERSATION,
        thread: {
          id: 'thread-1',
          pinned: false,
          archived: true,
          compactable: false,
          assistant: false,
        },
      },
      present: ['restore'],
      absent: ['pin', 'move', 'archive'],
    },
    {
      name: 'a screen without a conversation: no "This conversation", no views, no panel',
      context: { thread: null, panel: null, sidebarOpen: true, admin: false },
      present: ['new-chat'],
      absent: ['pin', 'rename', 'export', 'view:schema', 'open-panel'],
    },
    {
      name: 'an administrator also gets the sections of the admin panel',
      context: { thread: null, panel: null, sidebarOpen: true, admin: true },
      present: [
        'go:admin:users',
        'go:admin:roles',
        'go:admin:sign-in',
        'go:admin:servers',
        'go:admin:models',
        'go:admin:library',
        'go:admin:instructions',
        'go:admin:appearance',
        'setting:signIn',
        'setting:toolResults',
        'setting:modelDefaults',
        'setting:modelProviders',
        'setting:modelCatalog',
        'setting:conversationFiles',
        'setting:newRecords',
        'setting:agentRuns',
        'setting:selfLearning',
        'setting:instructions',
        'setting:organizationTheme',
      ],
      absent: [],
    },
  ])('$name', ({ context, present, absent }) => {
    const keys = paletteGroups(context).flatMap((group) =>
      group.commands.map(commandKey),
    );
    expect(keys).toEqual(expect.arrayContaining(present));
    expect(keys.filter((key) => absent.includes(key))).toEqual([]);
  });
});

// command-palette.md, «Ввод»: the typed text is found in a name whatever its case, and yo matches ie. Red when the
// filter is case-sensitive or tells the two letters apart.
describe('filterGroups — the commands whose name holds the typed text', () => {
  const groups = paletteGroups(IN_CONVERSATION);
  const ruRename = uiMessages.ru.shell.palette.commands.rename;
  // The Russian name with its first ie (U+0435) typed as yo (U+0451), built from the catalogue rather than written here.
  const withYo = ruRename
    .replace(String.fromCodePoint(0x435), String.fromCodePoint(0x451))
    .slice(0, 6);

  it.each<{
    readonly name: string;
    readonly query: string;
    readonly names: typeof uiMessages.en.shell;
    readonly expected: Array<[string, string[]]>;
  }>([
    {
      name: 'upper case finds a lower-case name',
      query: 'ARCHIVE',
      names: uiMessages.en.shell,
      expected: [
        ['thread', ['archive']],
        ['general', ['open-archive']],
      ],
    },
    {
      name: 'yo typed for ie',
      query: withYo,
      names: uiMessages.ru.shell,
      expected: [['thread', ['rename']]],
    },
    {
      name: 'nothing matches: no group',
      query: 'zzz',
      names: uiMessages.en.shell,
      expected: [],
    },
  ])('$name', ({ query, names, expected }) => {
    expect(shape(filterGroups(groups, query, namesFrom(names)))).toEqual(
      expected,
    );
  });
});
