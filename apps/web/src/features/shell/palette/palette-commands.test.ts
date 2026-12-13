import { describe, expect, it } from 'vitest';
import enShell from '@/i18n/translations/en/shell.json';
import ruShell from '@/i18n/translations/ru/shell.json';
import {
  commandKey,
  filterGroups,
  paletteGroups,
  type PaletteCommand,
  type PaletteContext,
} from './palette-commands';

/** The names a command shows: the catalogue's palette commands; views and pages by their key, enough to filter. */
const namesFrom =
  (catalogue: typeof enShell) =>
  (command: PaletteCommand): string =>
    command.kind === 'view' ||
    command.kind === 'go' ||
    command.kind === 'setting'
      ? commandKey(command)
      : catalogue.palette.commands[command.kind];

const shape = (groups: ReturnType<typeof paletteGroups>) =>
  groups.map((group) => [group.id, group.commands.map(commandKey)]);

const IN_CONVERSATION: PaletteContext = {
  thread: { pinned: false, archived: false, compactable: false },
  panel: { open: false, views: ['schema', 'files'], hasClosedTab: false },
  sidebarOpen: true,
  admin: false,
};

const GO_TO = [
  'go:chats',
  'go:tasks',
  'go:agents',
  'go:library',
  'go:apps',
  'go:schedules',
  'go:account',
];

/** «Settings» of a user: the sections of "My access" only. */
const SETTINGS = [
  'setting:connections',
  'setting:myModels',
  'setting:memory',
  'setting:password',
  'setting:theme',
  'setting:language',
  'setting:notifications',
];

const GENERAL_IN_CONVERSATION = [
  'new-chat',
  'import',
  'open-archive',
  'collapse-list',
  'open-panel',
  'shortcuts',
  'tour',
];

// AC-10.5, AC-10.6: the palette's groups follow where it was opened. Red when a user sees the admin sections,
// the conversation's commands stand without a conversation, or an archived one offers pin and section.
describe('paletteGroups — the commands of where the palette was opened', () => {
  it.each<{
    readonly name: string;
    readonly context: PaletteContext;
    readonly expected: Array<[string, string[]]>;
  }>([
    {
      name: 'a conversation in the date groups',
      context: IN_CONVERSATION,
      expected: [
        [
          'thread',
          [
            'find-in-conversation',
            'pin',
            'move',
            'archive',
            'rename',
            'export',
            'copy-link',
          ],
        ],
        ['general', GENERAL_IN_CONVERSATION],
        ['views', ['view:schema', 'view:files']],
        ['goTo', GO_TO],
        ['settings', SETTINGS],
      ],
    },
    {
      name: 'a pinned conversation, the panel open with a closed tab, the list collapsed',
      context: {
        ...IN_CONVERSATION,
        thread: { pinned: true, archived: false, compactable: false },
        panel: { open: true, views: ['schema'], hasClosedTab: true },
        sidebarOpen: false,
      },
      expected: [
        [
          'thread',
          [
            'find-in-conversation',
            'unpin',
            'move',
            'archive',
            'rename',
            'export',
            'copy-link',
          ],
        ],
        [
          'general',
          [
            'new-chat',
            'import',
            'open-archive',
            'expand-list',
            'hide-panel',
            'reopen-tab',
            'shortcuts',
            'tour',
          ],
        ],
        ['views', ['view:schema']],
        ['goTo', GO_TO],
        ['settings', SETTINGS],
      ],
    },
    {
      // context-compaction AC-07.1, AC-07.2: red when "Compact context" stands without `compactable`.
      name: 'a conversation the view calls compactable: "Compact context" ends "This conversation"',
      context: {
        ...IN_CONVERSATION,
        thread: { pinned: false, archived: false, compactable: true },
      },
      expected: [
        [
          'thread',
          [
            'find-in-conversation',
            'pin',
            'move',
            'archive',
            'rename',
            'export',
            'copy-link',
            'compact',
          ],
        ],
        ['general', GENERAL_IN_CONVERSATION],
        ['views', ['view:schema', 'view:files']],
        ['goTo', GO_TO],
        ['settings', SETTINGS],
      ],
    },
    {
      name: 'an archived conversation: no pin and no section',
      context: {
        ...IN_CONVERSATION,
        thread: { pinned: false, archived: true, compactable: false },
      },
      expected: [
        [
          'thread',
          ['find-in-conversation', 'restore', 'rename', 'export', 'copy-link'],
        ],
        ['general', GENERAL_IN_CONVERSATION],
        ['views', ['view:schema', 'view:files']],
        ['goTo', GO_TO],
        ['settings', SETTINGS],
      ],
    },
    {
      name: 'a screen without a conversation: no "This conversation", no views, no panel',
      context: { thread: null, panel: null, sidebarOpen: true, admin: false },
      expected: [
        [
          'general',
          [
            'new-chat',
            'import',
            'open-archive',
            'collapse-list',
            'shortcuts',
            'tour',
          ],
        ],
        ['goTo', GO_TO],
        ['settings', SETTINGS],
      ],
    },
    {
      name: 'an administrator also gets the sections of the admin panel',
      context: { thread: null, panel: null, sidebarOpen: true, admin: true },
      expected: [
        [
          'general',
          [
            'new-chat',
            'import',
            'open-archive',
            'collapse-list',
            'shortcuts',
            'tour',
          ],
        ],
        [
          'goTo',
          [
            ...GO_TO,
            'go:admin:users',
            'go:admin:roles',
            'go:admin:sign-in',
            'go:admin:servers',
            'go:admin:models',
            'go:admin:library',
            'go:admin:instructions',
            'go:admin:appearance',
          ],
        ],
        [
          'settings',
          [
            ...SETTINGS,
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
        ],
      ],
    },
  ])('$name', ({ context, expected }) => {
    expect(shape(paletteGroups(context))).toEqual(expected);
  });
});

// command-palette.md, «Ввод»: the typed text is found in a name whatever its case, and yo matches ie. Red when the
// filter is case-sensitive or tells the two letters apart.
describe('filterGroups — the commands whose name holds the typed text', () => {
  const groups = paletteGroups(IN_CONVERSATION);
  const ruRename = ruShell.palette.commands.rename;
  // The Russian name with its first ie (U+0435) typed as yo (U+0451), built from the catalogue rather than written here.
  const withYo = ruRename
    .replace(String.fromCodePoint(0x435), String.fromCodePoint(0x451))
    .slice(0, 6);

  it.each<{
    readonly name: string;
    readonly query: string;
    readonly names: typeof enShell;
    readonly expected: Array<[string, string[]]>;
  }>([
    {
      name: 'upper case finds a lower-case name',
      query: 'ARCHIVE',
      names: enShell,
      expected: [
        ['thread', ['archive']],
        ['general', ['open-archive']],
      ],
    },
    {
      name: 'yo typed for ie',
      query: withYo,
      names: ruShell,
      expected: [['thread', ['rename']]],
    },
    {
      name: 'nothing matches: no group',
      query: 'zzz',
      names: enShell,
      expected: [],
    },
  ])('$name', ({ query, names, expected }) => {
    expect(shape(filterGroups(groups, query, namesFrom(names)))).toEqual(
      expected,
    );
  });
});
