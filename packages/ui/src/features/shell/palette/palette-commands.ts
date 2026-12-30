import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowRightIcon,
  FileDownIcon,
  FileUpIcon,
  FolderInputIcon,
  FoldVerticalIcon,
  KeyboardIcon,
  LinkIcon,
  PanelLeftIcon,
  PanelLeftOpenIcon,
  PanelRightIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  RotateCcwIcon,
  SearchIcon,
  SettingsIcon,
  SignpostIcon,
  SquarePenIcon,
  SquareStackIcon,
  type LucideIcon,
} from 'lucide-react';

import {
  ADMIN_SECTION_IDS,
  adminPath,
  LIBRARY_PATH,
  spacePath,
  trackerPath,
  type AdminSection,
  type PanelTabKind,
} from '@overture-os/client';
import { ACCOUNT_PATH, SCHEDULES_PATH } from '@overture-os/contracts';

import { foldForMatch } from '../../../fold-for-match';
import type { Shortcut } from '../../../keyboard-shortcuts';
import { PROJECT_ICON } from '../../../project-icon';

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

/** A command of the conversation on screen; it carries that conversation. */
export type ThreadCommand = {
  kind:
    | 'find-in-conversation'
    | 'pin'
    | 'unpin'
    | 'move'
    | 'archive'
    | 'restore'
    | 'rename'
    | 'export'
    | 'copy-link'
    | 'compact';
  threadId: string;
};

/** A command that needs no conversation. */
export type GeneralCommand =
  | { kind: 'new-chat' }
  | { kind: 'import' }
  | { kind: 'open-projects' }
  | { kind: 'open-archive' }
  | { kind: 'collapse-list' }
  | { kind: 'expand-list' }
  | { kind: 'open-panel' }
  | { kind: 'hide-panel' }
  | { kind: 'reopen-tab' }
  | { kind: 'shortcuts' }
  | { kind: 'view'; view: PanelTabKind }
  | { kind: 'tour' }
  | { kind: 'go'; target: GoTarget }
  | { kind: 'setting'; label: SettingsLabel };

/**
 * A command of the palette: each one is the action of an existing button or menu item, so it carries only which action
 * and, for a toggle, what it does now.
 */
export type PaletteCommand = ThreadCommand | GeneralCommand;

type PaletteGroupId = 'thread' | 'general' | 'views' | 'goTo' | 'settings';

export type PaletteGroup = {
  id: PaletteGroupId;
  commands: PaletteCommand[];
};

/** Where the palette was opened (HO-11): it decides which commands the groups hold. */
export type PaletteContext = {
  /**
   * The conversation on screen with its place; null without one. An archived one keeps its place until restored.
   * `compactable` — the view offers "Compact context" (context-compaction KD-10); `assistant` — the permanent
   * conversation with the assistant, which keeps its place and its name.
   */
  thread: {
    id: string;
    pinned: boolean;
    archived: boolean;
    compactable: boolean;
    assistant: boolean;
  } | null;
  /**
   * A conversation's screen with the panel: "Open panel"/"Hide panel", the views of the menu «+» and whether a closed
   * tab can be reopened.
   */
  panel: {
    open: boolean;
    views: readonly PanelTabKind[];
    hasClosedTab: boolean;
  } | null;
  sidebarOpen: boolean;
  /** The viewer is an administrator. */
  admin: boolean;
};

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
      return LIBRARY_PATH;
    case 'space':
      return spacePath();
    case 'schedules':
      return SCHEDULES_PATH;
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

/** The commands a conversation offers, in the order of the group. */
function threadCommandKinds({
  pinned,
  archived,
  compactable,
  assistant,
}: NonNullable<PaletteContext['thread']>): ThreadCommand['kind'][] {
  const kinds: ThreadCommand['kind'][] = ['find-in-conversation'];
  // An archived conversation keeps its place until it is restored: no pin and no section.
  if (!archived && !assistant) kinds.push(pinned ? 'unpin' : 'pin', 'move');
  if (!assistant) kinds.push(archived ? 'restore' : 'archive', 'rename');
  kinds.push('export', 'copy-link');
  if (compactable) kinds.push('compact');
  return kinds;
}

/** The palette's groups for where it was opened (HO-11, AC-10.5, AC-10.6); a group without commands is left out. */
export function paletteGroups({
  thread,
  panel,
  sidebarOpen,
  admin,
}: PaletteContext): PaletteGroup[] {
  const threadCommands: PaletteCommand[] =
    thread === null
      ? []
      : threadCommandKinds(thread).map((kind) => ({
          kind,
          threadId: thread.id,
        }));
  const general: PaletteCommand[] = [
    { kind: 'new-chat' },
    { kind: 'import' },
    { kind: 'open-projects' },
    { kind: 'open-archive' },
    { kind: sidebarOpen ? 'collapse-list' : 'expand-list' },
    ...(panel === null
      ? []
      : [{ kind: panel.open ? 'hide-panel' : 'open-panel' } as const]),
    ...(panel?.hasClosedTab === true ? [{ kind: 'reopen-tab' } as const] : []),
    { kind: 'shortcuts' },
    { kind: 'tour' },
  ];
  const views: PaletteCommand[] =
    panel === null ? [] : panel.views.map((view) => ({ kind: 'view', view }));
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
    { id: 'thread', commands: threadCommands },
    { id: 'general', commands: general },
    { id: 'views', commands: views },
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
  const folded = foldForMatch(query.trim());
  if (folded === '') return groups.filter((group) => group.commands.length > 0);
  return groups
    .map((group) => ({
      id: group.id,
      commands: group.commands.filter((command) =>
        foldForMatch(nameOf(command)).includes(folded),
      ),
    }))
    .filter((group) => group.commands.length > 0);
}

/** The keys shown on the command's row; null for a command without them. */
export function commandShortcut(command: PaletteCommand): Shortcut | null {
  switch (command.kind) {
    case 'new-chat':
      return 'new-chat';
    case 'collapse-list':
    case 'expand-list':
      return 'toggle-sidebar';
    case 'shortcuts':
      return 'shortcuts';
    case 'find-in-conversation':
      return 'find-in-conversation';
    default:
      return null;
  }
}

const COMMAND_ICONS: Readonly<Record<PaletteCommand['kind'], LucideIcon>> = {
  'find-in-conversation': SearchIcon,
  pin: PinIcon,
  unpin: PinOffIcon,
  move: FolderInputIcon,
  archive: ArchiveIcon,
  restore: ArchiveRestoreIcon,
  rename: PencilIcon,
  export: FileDownIcon,
  'copy-link': LinkIcon,
  // The icon of the feed's compaction line (event-line.tsx).
  compact: FoldVerticalIcon,
  'new-chat': SquarePenIcon,
  import: FileUpIcon,
  'open-projects': PROJECT_ICON,
  'open-archive': ArchiveIcon,
  'collapse-list': PanelLeftIcon,
  'expand-list': PanelLeftOpenIcon,
  'open-panel': PanelRightIcon,
  'hide-panel': PanelRightIcon,
  'reopen-tab': RotateCcwIcon,
  shortcuts: KeyboardIcon,
  tour: SignpostIcon,
  view: SquareStackIcon,
  go: ArrowRightIcon,
  setting: SettingsIcon,
};

/** The icon of the command's row. */
export const commandIcon = (command: PaletteCommand): LucideIcon =>
  COMMAND_ICONS[command.kind];
