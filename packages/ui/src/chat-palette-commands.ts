import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  FileDownIcon,
  FileUpIcon,
  FoldVerticalIcon,
  FolderInputIcon,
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
  SquarePenIcon,
  SquareStackIcon,
  type LucideIcon,
} from 'lucide-react';
import type { PanelTabKind } from '@overture-os/client';
import type { Shortcut } from './keyboard-shortcuts';
import { foldForMatch } from './fold-for-match';
export type ChatPaletteCommand =
  | { kind: 'find-in-conversation' }
  | { kind: 'pin' }
  | { kind: 'unpin' }
  | { kind: 'move' }
  | { kind: 'archive' }
  | { kind: 'restore' }
  | { kind: 'rename' }
  | { kind: 'export' }
  | { kind: 'copy-link' }
  | { kind: 'compact' }
  | { kind: 'new-chat' }
  | { kind: 'import' }
  | { kind: 'open-archive' }
  | { kind: 'collapse-list' }
  | { kind: 'expand-list' }
  | { kind: 'open-panel' }
  | { kind: 'hide-panel' }
  | { kind: 'reopen-tab' }
  | { kind: 'shortcuts' }
  | { kind: 'view'; view: PanelTabKind };
export type ChatPaletteContext = {
  /**
   * The conversation on screen with its place; null without one. An archived one keeps its place until restored.
   * `compactable` — the view offers "Compact context" (context-compaction KD-10).
   */
  thread: { pinned: boolean; archived: boolean; compactable: boolean } | null;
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
};

export function chatPaletteGroups({
  thread,
  panel,
  sidebarOpen,
}: ChatPaletteContext): {
  id: 'thread' | 'general' | 'views';
  commands: ChatPaletteCommand[];
}[] {
  const threadCommands: ChatPaletteCommand[] =
    thread === null
      ? []
      : [
          { kind: 'find-in-conversation' },
          // An archived conversation keeps its place until it is restored: no pin and no section.
          ...(thread.archived
            ? []
            : [
                { kind: thread.pinned ? 'unpin' : 'pin' } as const,
                { kind: 'move' } as const,
              ]),
          { kind: thread.archived ? 'restore' : 'archive' },
          { kind: 'rename' },
          { kind: 'export' },
          { kind: 'copy-link' },
          ...(thread.compactable ? [{ kind: 'compact' } as const] : []),
        ];
  const general: ChatPaletteCommand[] = [
    { kind: 'new-chat' },
    { kind: 'import' },
    { kind: 'open-archive' },
    { kind: sidebarOpen ? 'collapse-list' : 'expand-list' },
    ...(panel === null
      ? []
      : [{ kind: panel.open ? 'hide-panel' : 'open-panel' } as const]),
    ...(panel?.hasClosedTab === true ? [{ kind: 'reopen-tab' } as const] : []),
    { kind: 'shortcuts' },
  ];
  const views: ChatPaletteCommand[] =
    panel === null ? [] : panel.views.map((view) => ({ kind: 'view', view }));
  return [
    { id: 'thread', commands: threadCommands },
    { id: 'general', commands: general },
    { id: 'views', commands: views },
  ];
}
export function commandShortcut(command: { kind: string }): Shortcut | null {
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

export function filterPaletteGroups<C, G extends string>(
  groups: readonly { id: G; commands: C[] }[],
  query: string,
  nameOf: (command: C) => string,
): { id: G; commands: C[] }[] {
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

const COMMAND_ICONS: Readonly<
  Record<Exclude<ChatPaletteCommand['kind'], 'view'>, LucideIcon>
> = {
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
  'open-archive': ArchiveIcon,
  'collapse-list': PanelLeftIcon,
  'expand-list': PanelLeftOpenIcon,
  'open-panel': PanelRightIcon,
  'hide-panel': PanelRightIcon,
  'reopen-tab': RotateCcwIcon,
  shortcuts: KeyboardIcon,
};

export const chatCommandIcon = (command: ChatPaletteCommand) =>
  command.kind === 'view' ? SquareStackIcon : COMMAND_ICONS[command.kind];
