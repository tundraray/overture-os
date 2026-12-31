'use client';

import {
  ARCHIVE_PATH,
  PROJECTS_PATH,
  type PanelTab,
} from '@overture-os/client';
import { threadPath } from '@overture-os/contracts';

import { useAppPath, useLogger } from '../../../app-platform';
import { anchorFocusTarget, focusShellTarget } from '../../../focus';
import { useShellActions } from '../../../lib/shell/shell-actions';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useCopyThreadLink } from '../../../lib/shell/use-copy-thread-link';
import { useExportThread } from '../../../lib/shell/use-export-thread';
import { useRestoreFromArchive } from '../../../lib/shell/use-restore-from-archive';
import { useSidebar } from '../../../sidebar';
import { useFeed } from '../../chat/feed/feed-context';
import {
  useArchivedNotice,
  useArchiveThread,
} from '../history/use-archive-thread';

import {
  goTargetPath,
  type GeneralCommand,
  type ThreadCommand,
} from './palette-commands';
import type { PaletteChoice, PaletteStep } from './palette-list';
import { SETTINGS_INDEX, settingsHref } from './settings-index';

type PaletteChoiceInput = {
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

/** What choosing a row of the palette does: a command, a found conversation, a section or a step's name. */
export function usePaletteChoice({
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

  const runThreadCommand = ({ kind, threadId }: ThreadCommand): void => {
    switch (kind) {
      case 'move':
        goToStep({ kind: 'move', threadId });
        return;
      case 'rename':
        goToStep({ kind: 'rename' });
        return;
      case 'pin':
      case 'unpin':
        onRun(
          () =>
            void services.places.place(threadId, {
              place: kind === 'pin' ? 'pinned' : 'dates',
            }),
        );

        return;
      case 'archive':
        onRun(
          () =>
            void archiveThread({ id: itemId, remoteId: threadId }).then(
              (done) => {
                if (done) {
                  showArchivedNotice(title, () => void restore(threadId));
                }
              },
            ),
        );

        return;
      case 'restore':
        onRun(() => void restore(threadId));
        return;
      case 'export':
        onRun(() => void exportThread(threadId, title));
        return;
      case 'copy-link':
        onRun(() => void copyThreadLink(threadId));
        return;
      case 'compact':
        // A failure is logged by the store; 409 re-reads the view and the command goes.
        onRun(() => void feed?.compact().catch(() => undefined));
        return;
      case 'find-in-conversation':
        onRun(() => actions.findInConversation());
        return;
    }
  };

  const runGeneralCommand = (command: GeneralCommand): void => {
    switch (command.kind) {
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
    }
  };

  return (option: PaletteChoice): void => {
    switch (option.kind) {
      case 'command': {
        const { command } = option;
        if ('threadId' in command) runThreadCommand(command);
        else onRun(() => runGeneralCommand(command));

        return;
      }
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
        onRun(
          () =>
            void services.places.place(option.threadId, {
              place: 'section',
              sectionId: option.sectionId,
            }),
        );

        return;
      case 'new-section':
        goToStep({ kind: 'section-name', threadId: option.threadId });
        return;
      case 'remove-from-section':
        onRun(
          () => void services.places.place(option.threadId, { place: 'dates' }),
        );

        return;
      case 'save':
        saveName();
        return;
    }
  };
}
