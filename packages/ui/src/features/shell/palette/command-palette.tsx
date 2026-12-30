'use client';

import { useAui, useAuiState } from '@assistant-ui/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  isChatRoute,
  isSearchActive,
  parseShellRoute,
  type FeedStore,
  type PanelTab,
} from '@overture-os/client';

import { useAppPath } from '../../../app-platform';
import type { ChatTasks } from '../../../lib/shell/chat-tasks';
import { useMainViewState } from '../../../lib/shell/main-view-state';
import { useShellActions } from '../../../lib/shell/shell-actions';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useAdminRight } from '../../../lib/shell/use-admin-right';
import { useAdminTitles } from '../../../lib/shell/use-admin-titles';
import { useIsAssistant } from '../../../lib/shell/use-assistant';
import { useShownSearch } from '../../../lib/shell/use-shown-search';
import { useSidebar } from '../../../sidebar';
import { useThreadDocuments } from '../../chat/cards/notepad-document';
import { FeedProvider, useFeedSelector } from '../../chat/feed/feed-context';
import { useShellDialog } from '../shell-actions-provider';
import { menuViews } from '../workspace/panel-tabs';
import { selectRun } from '../workspace/schema-panel';

import { usePaletteChoice } from './palette-choice';
import {
  filterGroups,
  paletteGroups,
  type PaletteCommand,
} from './palette-commands';
import { PaletteDialog, PaletteList, type PaletteStep } from './palette-list';

type PaletteProps = {
  /** The conversation on screen's store: whether it is archived and its run, for its commands and views. */
  feed: FeedStore | null;
  /** The conversation's task list, which decides the view «Plan» of the menu «+». */
  chatTasks: ChatTasks;
  /** Whether the chat of the address is shown: its commands and views exist only then. */
  placeShown: boolean;
};

/**
 * HO-11: the command palette over any screen (history-organisation KD-5), opened by Ctrl/⌘+K. A chosen command runs
 * once the window has closed, so the focus it sets is not taken back by the window's own return of focus.
 */
export function CommandPalette({ feed, chatTasks, placeShown }: PaletteProps) {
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
            placeShown={placeShown}
            step={step}
            onStep={setStep}
            onRun={run}
          />
        </FeedProvider>
      )}
    </PaletteDialog>
  );
}

type PaletteBodyProps = Pick<PaletteProps, 'placeShown'> & {
  chatTasks: ChatTasks;
  step: PaletteStep | null;
  onStep: (step: PaletteStep | null) => void;
  /** Closes the window and runs `action` once it has gone. */
  onRun: (action: () => void) => void;
};

/** The open palette's field and list; mounted only while the window is open, so a closed palette reads nothing. */
function PaletteBody({
  chatTasks,
  placeShown,
  step,
  onStep,
  onRun,
}: PaletteBodyProps) {
  const t = useTranslations('shell');
  const tLibrary = useTranslations('library');
  const aui = useAui();
  const services = useShellServices();
  const route = parseShellRoute(useAppPath());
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
  const search = useShownSearch(services.paletteSearch);

  const [query, setQuery] = useState('');
  const [stepText, setStepText] = useState('');
  const [nameError, setNameError] = useState(false);

  const inChat = placeShown && isChatRoute(route);
  const remoteId =
    placeShown && route.kind === 'chat' ? mainRemoteId : undefined;
  const assistant = useIsAssistant(remoteId);
  const sectionId =
    remoteId === undefined
      ? null
      : (sections.find((section) => section.threadIds.includes(remoteId))?.id ??
        null);
  const views: PanelTab[] = inChat
    ? menuViews({ chatTasks, documents, run: runOfThread, assistant })
    : [];
  const sidebarOpen = sidebar.isMobile ? sidebar.openMobile : sidebar.open;

  const groups = paletteGroups({
    thread:
      remoteId === undefined
        ? null
        : {
            id: remoteId,
            pinned: pinnedIds.includes(remoteId),
            archived,
            compactable,
            assistant,
          },
    panel: inChat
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
          case 'activity':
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
    setStepText(next?.kind === 'rename' ? (title ?? '') : '');
    setNameError(false);
    onStep(next);
  };

  const saveName = (): void => {
    const name = stepText.trim();
    if (name === '') {
      setNameError(true);
      return;
    }
    if (step?.kind === 'section-name') {
      const { threadId } = step;
      onRun(() => void services.places.createSectionWith(threadId, name));
      return;
    }
    // The same path as the list's rename field (chat-shell SB-08): the runtime renames and rolls back on a refusal.
    onRun(() => {
      if (name !== title) aui.threads.item({ id: itemId }).rename(name);
    });
  };

  const choose = usePaletteChoice({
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
      goBack={() =>
        goToStep(
          step?.kind === 'section-name'
            ? { kind: 'move', threadId: step.threadId }
            : null,
        )
      }
      nameError={nameError}
      sections={sections}
      sectionId={sectionId}
      nameOf={nameOf}
      choose={choose}
    />
  );
}
