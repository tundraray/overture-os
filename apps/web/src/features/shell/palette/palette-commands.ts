import { ACCOUNT_PATH } from '@overture-os/contracts';
import {
  ADMIN_SECTION_IDS,
  adminPath,
  libraryPath,
  schedulesPath,
  spacePath,
  trackerPath,
  type AdminSection,
} from '@/lib/shell-route';
import {
  chatPaletteGroups,
  filterPaletteGroups,
  type ChatPaletteContext,
  type ChatPaletteCommand,
} from '@overture-os/ui';
import { SETTINGS_INDEX, type SettingsLabel } from './settings-index';

/** A page of the group "Go to": a rail section, "My access" or a section of the admin panel. */
export type GoTarget =
  | 'chats'
  | 'tasks'
  | 'library'
  | 'space'
  | 'schedules'
  | 'account'
  | { admin: AdminSection };

/**
 * A command of the palette (history-organisation KD-5): each one is the action of an existing button or menu item, so
 * it carries only which action and, for a toggle, what it does now.
 */
export type PaletteCommand =
  | ChatPaletteCommand
  | { kind: 'tour' }
  | { kind: 'go'; target: GoTarget }
  | { kind: 'setting'; label: SettingsLabel };

type PaletteGroupId = 'thread' | 'general' | 'views' | 'goTo' | 'settings';

type PaletteGroup = {
  id: PaletteGroupId;
  commands: PaletteCommand[];
};

/** Where the palette was opened (HO-11): it decides which commands the groups hold. */
export type PaletteContext = ChatPaletteContext & { admin: boolean };

/** One key per command: the palette's option value and the test's name for it. */
export function commandKey(command: PaletteCommand): string {
  if (command.kind === 'view') return `view:${command.view}`;
  if (command.kind === 'setting') return `setting:${command.label}`;
  if (command.kind === 'go')
    return `go:${typeof command.target === 'string' ? command.target : `admin:${command.target.admin}`}`;
  return command.kind;
}

/** Where a "Go to" command leads. */
export function goTargetPath(target: GoTarget): string {
  if (typeof target !== 'string') return adminPath(target.admin);
  switch (target) {
    case 'chats':
      return '/';
    case 'tasks':
      return trackerPath();
    case 'library':
      return libraryPath();
    case 'space':
      return spacePath();
    case 'schedules':
      return schedulesPath();
    case 'account':
      return ACCOUNT_PATH;
  }
}

const RAIL_TARGETS: readonly GoTarget[] = [
  'chats',
  'tasks',
  'library',
  'space',
  'schedules',
  'account',
];

/** The palette's groups for where it was opened (HO-11, AC-10.5, AC-10.6); a group without commands is left out. */
export function paletteGroups({
  thread,
  panel,
  sidebarOpen,
  admin,
}: PaletteContext): PaletteGroup[] {
  const chat: PaletteGroup[] = chatPaletteGroups({
    thread,
    panel,
    sidebarOpen,
  });
  chat.find((group) => group.id === 'general')?.commands.push({ kind: 'tour' });
  const goTo: PaletteCommand[] = [
    ...RAIL_TARGETS.map((target) => ({ kind: 'go', target }) as const),
    ...(admin
      ? ADMIN_SECTION_IDS.map(
          (section) => ({ kind: 'go', target: { admin: section } }) as const,
        )
      : []),
  ];
  const settings: PaletteCommand[] = SETTINGS_INDEX.filter(
    (entry) => admin || !entry.admin,
  ).map((entry) => ({ kind: 'setting', label: entry.label }));
  const groups: PaletteGroup[] = [
    ...chat,
    { id: 'goTo', commands: goTo },
    { id: 'settings', commands: settings },
  ];
  return groups.filter((group) => group.commands.length > 0);
}

/**
 * The commands whose name holds the typed text (command-palette.md, «Ввод»); a group left empty goes. An empty query
 * keeps every command.
 */
export function filterGroups(
  groups: readonly PaletteGroup[],
  query: string,
  nameOf: (command: PaletteCommand) => string,
): PaletteGroup[] {
  return filterPaletteGroups(groups, query, nameOf);
}
