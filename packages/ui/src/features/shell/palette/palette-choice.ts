'use client';

import { threadPath } from '@overture-os/contracts';
import {
  type PanelTab,
  ARCHIVE_PATH,
  PROJECTS_PATH,
} from '@overture-os/client';
import { useSidebar } from '../../../sidebar';
import type { PaletteStep, PaletteChoice } from './palette-list';
import { useAppPath, useLogger } from '../../../app-platform';
import { anchorFocusTarget, focusShellTarget } from '../../../focus';
import { useFeed } from '../../chat/feed/feed-context';
import { useShellActions } from '../../../lib/shell/shell-actions';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useCopyThreadLink } from '../../../lib/shell/use-copy-thread-link';
import { useExportThread } from '../../../lib/shell/use-export-thread';
import {
  useArchivedNotice,
  useArchiveThread,
} from '../history/use-archive-thread';
import { useRestoreFromArchive } from '../../../lib/shell/use-restore-from-archive';
import { goTargetPath, type PaletteCommand } from './palette-commands';
import { SETTINGS_INDEX, settingsHref } from './settings-index';

type PaletteChoiceInput = {
  /** The conversation open in the main area; absent outside a conversation. */
  remoteId: string | undefined;
  /** The runtime's item of the open conversation and its title. */
  itemId: string;
  title: string | undefined;
  /** The views the panel offers now, and the conversation the panel shows. */
  views: readonly PanelTab[];
  panelThreadId: string | null;
  /** Closes the window and runs `action` once it has gone. */
  onRun: (action: () => void) => void;
  goToStep: (next: PaletteStep | null) => void;
  saveName: () => void;
};

/** What choosing a row of the palette does (HO-11): a command, a found conversation, a section or a step's name. */
export function usePaletteChoice({
  remoteId,
  itemId,
  title,
  views,
  panelThreadId,
  onRun,
  goToStep,
  saveName,
}: PaletteChoiceInput): (option: PaletteChoice) => void {
  const logger = useLogger();
  const services = useShellServices();
  const actions = useShellActions();
  const sidebar = useSidebar();
  const archiveThread = useArchiveThread();
  const showArchivedNotice = useArchivedNotice();
  const restore = useRestoreFromArchive();
  const copyThreadLink = useCopyThreadLink();
  const exportThread = useExportThread();
  const pathname = useAppPath();
  const feed = useFeed();

  const runCommand = (command: PaletteCommand): void => {
    const thread = remoteId;
    switch (command.kind) {
      case 'move':
        goToStep('move');
        return;
      case 'rename':
        goToStep('rename');
        return;
      default:
        break;
    }
    onRun(() => {
      switch (command.kind) {
        case 'pin':
        case 'unpin':
          if (thread !== undefined)
            void services.places.place(thread, {
              place: command.kind === 'pin' ? 'pinned' : 'dates',
            });
          return;
        case 'archive':
          if (thread === undefined) return;
          void archiveThread({ id: itemId, remoteId: thread }).then((done) => {
            if (done) showArchivedNotice(title, () => void restore(thread));
          });
          return;
        case 'restore':
          if (thread !== undefined) void restore(thread);
          return;
        case 'export':
          if (thread !== undefined) void exportThread(thread, title);
          return;
        case 'copy-link':
          if (thread !== undefined) void copyThreadLink(thread);
          return;
        case 'compact':
          // A failure is logged by the store; 409 re-reads the view and the command goes (context-compaction KD-10).
          feed?.compact().catch(() => undefined);
          return;
        case 'find-in-conversation':
          actions.findInConversation();
          return;
        case 'new-chat':
          actions.newChat();
          return;
        case 'import':
          actions.importFromFile();
          return;
        case 'open-projects':
          actions.leaveTo(PROJECTS_PATH);
          return;
        case 'open-archive':
          actions.leaveTo(ARCHIVE_PATH);
          return;
        case 'collapse-list':
        case 'expand-list':
          sidebar.toggleSidebar();
          return;
        case 'open-panel':
        case 'hide-panel':
          services.panel.toggle();
          return;
        case 'shortcuts':
          actions.openShortcuts();
          return;
        case 'tour':
          actions.openTour();
          return;
        case 'view': {
          const tab = views.find((view) => view.kind === command.view);
          if (tab !== undefined) services.panel.open(panelThreadId, tab);
          return;
        }
        case 'reopen-tab':
          actions.reopenClosedTab();
          return;
        case 'go':
          actions.leaveTo(goTargetPath(command.target));
          return;
        case 'setting': {
          const entry = SETTINGS_INDEX.find(
            (candidate) => candidate.label === command.label,
          );
          if (entry === undefined) return;
          // Another page focuses the group from its address once it opens; on its own page the group is focused here.
          if (pathname !== entry.path) {
            actions.leaveTo(settingsHref(entry));
            return;
          }
          focusShellTarget(
            entry.anchor === null
              ? 'page-title'
              : anchorFocusTarget(entry.anchor),
            logger,
            { byCommand: true },
          );
          return;
        }
        default:
          return;
      }
    });
  };

  return (option: PaletteChoice): void => {
    const thread = remoteId;
    switch (option.kind) {
      case 'command':
        runCommand(option.command);
        return;
      case 'match': {
        const { match, position } = option;
        onRun(() => {
          services.paletteSearch.open(match, position);
          actions.leaveTo(threadPath(match.threadId));
        });
        return;
      }
      case 'retry':
        services.paletteSearch.retry();
        return;
      case 'section':
        onRun(() => {
          if (thread !== undefined)
            void services.places.place(thread, {
              place: 'section',
              sectionId: option.sectionId,
            });
        });
        return;
      case 'new-section':
        goToStep('section-name');
        return;
      case 'remove-from-section':
        onRun(() => {
          if (thread !== undefined)
            void services.places.place(thread, { place: 'dates' });
        });
        return;
      case 'save':
        saveName();
        return;
    }
  };
}
