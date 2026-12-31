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

// the palette's groups follow where it was opened. Red when an administrator
// does not get the admin sections.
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

// The typed text is found in a name whatever its case. Red when the filter is case-sensitive.
describe('filterGroups — the commands whose name holds the typed text', () => {
  const groups = paletteGroups(IN_CONVERSATION);

  it.each<{
    readonly name: string;
    readonly query: string;
    readonly names: typeof uiMessages.en.shell;
    readonly expected: [string, string[]][];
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
  ])('$name', ({ query, names, expected }) => {
    expect(shape(filterGroups(groups, query, namesFrom(names)))).toEqual(
      expected,
    );
  });
});
