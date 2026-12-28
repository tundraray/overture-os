'use client';
import { useEffect, useRef, useState } from 'react';
import {
  useSidebar,
  PaletteDialog,
  PaletteList,
  chatCommandIcon,
} from '@overture-os/ui';
import { usePathname } from 'next/navigation';
import { useAui, useAuiState } from '@assistant-ui/react';
import { ArrowRightIcon, SettingsIcon, SignpostIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { useAdminTitles } from '@/components/admin-header';
import {
  FeedProvider,
  useFeedSelector,
} from '@/features/chat/feed/feed-context';
import type { FeedStore } from '@/features/chat/feed/feed-store';
import { useThreadDocuments } from '@/features/chat/cards/notepad-document';
import { isSearchActive } from '@overture-os/client';

import { menuViews } from '@/features/shell/workspace/panel-tabs';
import type { PanelTab } from '@/lib/shell/panel-store';
import { selectRun } from '@/features/shell/workspace/schema-panel';
import type { ChatTasks } from '@/lib/shell/chat-tasks';

import { parseShellRoute } from '@/lib/shell-route';
import { useMainViewState } from '@/lib/shell/main-view-state';
import { useShellDialog } from '@/features/shell/shell-actions-provider';
import { useShellActions } from '@/lib/shell/shell-actions';
import { useShellServices } from '@/lib/shell/shell-services';
import { useAdminRight } from '@/lib/shell/use-admin-right';
import {
  commandKey,
  filterGroups,
  paletteGroups,
  type PaletteCommand,
} from './palette-commands';
import { type PaletteStep, usePaletteChoice } from './palette-choice';
type PaletteProps = {
  /** The conversation on screen's store: whether it is archived and its run, for its commands and views. */
  feed: FeedStore | null;
  /** The conversation's task list, which decides the view «Plan» of the menu «+». */
  chatTasks: ChatTasks;
};

/**
 * HO-11: the command palette over any screen (history-organisation KD-5), opened by Ctrl/⌘+K. A chosen command runs
 * once the window has closed, so the focus it sets is not taken back by the window's own return of focus.
 */
export function CommandPalette({ feed, chatTasks }: PaletteProps) {
  const open = useShellDialog() === 'palette';
  const { closeShellDialog } = useShellActions();
  const { paletteSearch } = useShellServices();
  const [step, setStep] = useState<PaletteStep | null>(null);
  const close = () => {
    closeShellDialog();
    setStep(null);
    paletteSearch.clear();
  };
  return (
    <PaletteDialog
      open={open}
      close={close}
      back={step === null ? undefined : () => setStep(null)}
    >
      {(run) => (
        <FeedProvider feed={feed}>
          <PaletteBody
            chatTasks={chatTasks}
            step={step}
            onStep={setStep}
            onRun={run}
          />
        </FeedProvider>
      )}
    </PaletteDialog>
  );
}

type PaletteBodyProps = {
  chatTasks: ChatTasks;
  step: PaletteStep | null;
  onStep: (step: PaletteStep | null) => void;
  /** Closes the window and runs `action` once it has gone. */
  onRun: (action: () => void) => void;
};

/** The open palette's field and list; mounted only while the window is open, so a closed palette reads nothing. */
function PaletteBody({ chatTasks, step, onStep, onRun }: PaletteBodyProps) {
  const t = useTranslations('shell');
  const tLibrary = useTranslations('library');
  const aui = useAui();
  const services = useShellServices();
  const route = parseShellRoute(usePathname());
  const { mainRemoteId } = useMainViewState();
  const itemId = useAuiState((s) => s.threadListItem.id);
  const title = useAuiState((s) => s.threadListItem.title);
  const archived = useFeedSelector(
    (state) =>
      state.view?.kind === 'thread' && state.view.thread.archivedAt !== null,
    false,
  );
  const runOfThread = useFeedSelector(selectRun, null);
  const compactable = useFeedSelector(
    (state) => state.view?.kind === 'thread' && state.view.chat.compactable,
    false,
  );
  const panelThreadId = useStore(services.panel, (state) => state.threadId);
  const panelOpen = useStore(services.panel, (state) => state.open);
  const documents = useThreadDocuments(panelThreadId);
  const sections = useStore(services.places, (state) => state.sections);
  const pinnedIds = useStore(services.places, (state) => state.pinned);
  const sidebar = useSidebar();
  const admin = useAdminRight() === 'admin';
  const adminTitles = useAdminTitles();
  const search = useStore(services.paletteSearch);

  const [query, setQuery] = useState('');
  const [stepText, setStepText] = useState('');
  const [nameError, setNameError] = useState(false);

  const remoteId = route.kind === 'chat' ? mainRemoteId : undefined;
  const sectionId =
    remoteId === undefined
      ? null
      : (sections.find((section) => section.threadIds.includes(remoteId))?.id ??
        null);
  const views: PanelTab[] =
    route.kind === 'chat'
      ? menuViews({ chatTasks, documents, run: runOfThread })
      : [];
  const sidebarOpen = sidebar.isMobile ? sidebar.openMobile : sidebar.open;

  const groups = paletteGroups({
    thread:
      remoteId === undefined
        ? null
        : { pinned: pinnedIds.includes(remoteId), archived, compactable },
    panel:
      route.kind === 'chat'
        ? {
            open: panelOpen,
            views: views.map((view) => view.kind),
            // Read as the palette opens: the window closes before any change to the stack.
            hasClosedTab: services.panel.hasClosedTab(),
          }
        : null,
    sidebarOpen,
    admin,
  });

  const nameOf = (command: PaletteCommand): string => {
    switch (command.kind) {
      case 'view':
        switch (command.view) {
          case 'schema':
          case 'outline':
          case 'tasks':
          case 'documents':
          case 'files':
          case 'memory':
            return t(`panel.views.${command.view}`);
          case 'run':
            return tLibrary(
              runOfThread?.testRun === true ? 'testRun.tab' : 'training.tab',
            );
          default:
            return command.view;
        }
      case 'go': {
        const { target } = command;
        if (typeof target !== 'string')
          return adminTitles.section(target.admin);
        return target === 'account'
          ? t('userMenu.myAccess')
          : t(`sidebar.${target}`);
      }
      case 'setting':
        return t(`palette.settings.${command.label}`);
      default:
        return t(`palette.commands.${command.kind}`);
    }
  };

  const shown = filterGroups(groups, query, nameOf);
  const searching = step === null && isSearchActive(search);

  // One announcement per query once its search answers (command-palette.md, Accessibility).
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (!searching || search.status !== 'ready') return;
    const q = search.query.trim();
    if (announced.current === q) return;
    announced.current = q;
    const count = search.matches.length;
    services.announcer
      .getState()
      .announce(
        count > 0
          ? 'announce.conversationsFound'
          : 'announce.noConversationsFound',
        count > 0 ? { count } : undefined,
      );
  }, [searching, search, services]);

  const goToStep = (next: PaletteStep | null): void => {
    setStepText(next === 'rename' ? (title ?? '') : '');
    setNameError(false);
    onStep(next);
  };

  const saveName = (): void => {
    const name = stepText.trim();
    if (name === '') {
      setNameError(true);
      return;
    }
    const thread = remoteId;
    if (step === 'section-name') {
      onRun(() => {
        if (thread !== undefined)
          void services.places.createSectionWith(thread, name);
      });
      return;
    }
    // The same path as the list's rename field (chat-shell SB-08): the runtime renames and rolls back on a refusal.
    onRun(() => {
      if (name !== title) void aui.threads.item({ id: itemId }).rename(name);
    });
  };

  const choose = usePaletteChoice({
    remoteId,
    itemId,
    title,
    views,
    panelThreadId,
    onRun,
    goToStep,
    saveName,
  });

  const inputValue = step === null ? query : stepText;
  const onInputValue = (value: string): void => {
    if (step === null) {
      setQuery(value);
      services.paletteSearch.setQuery(value);
      return;
    }
    setStepText(value);
    if (value.trim() !== '') setNameError(false);
  };

  return (
    <PaletteList
      shown={shown}
      search={search}
      searching={searching}
      step={step}
      stepText={stepText}
      inputValue={inputValue}
      onInputValue={onInputValue}
      goBack={() => goToStep(step === 'section-name' ? 'move' : null)}
      nameError={nameError}
      sections={sections}
      sectionId={sectionId}
      nameOf={nameOf}
      commandKey={commandKey}
      iconOf={(command) =>
        command.kind === 'tour'
          ? SignpostIcon
          : command.kind === 'go'
            ? ArrowRightIcon
            : command.kind === 'setting'
              ? SettingsIcon
              : chatCommandIcon(command)
      }
      choose={choose}
    />
  );
}
