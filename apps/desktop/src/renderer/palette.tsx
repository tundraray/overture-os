import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'use-intl';
import { CommandIcon } from 'lucide-react';
import { toast } from 'sonner';
import type {
  ConversationMatch,
  ThreadSummary,
  ThreadListItem,
} from '@overture-os/contracts';
import {
  createSearchStore,
  isSearchActive,
  adjacentThread,
  groupThreads,
  type PanelStore,
  type HistoryPlacesStore,
} from '@overture-os/client';
import {
  PaletteDialog,
  PaletteList,
  ShortcutHelp,
  chatPaletteGroups,
  chatCommandIcon,
  filterPaletteGroups,
  useApplePlatform,
  useShellShortcuts,
  useSidebarShortcut,
  useSidebar,
  TooltipIconButton,
  shortcutLabel,
  type PaletteChoice,
  type PaletteStep,
  type ChatPaletteCommand,
} from '@overture-os/ui';
import { useThreadDocuments } from './conversation-documents';
import { desktopPanelViews } from './panel-views';
import type { HistoryActions } from './history-actions';
import type { OverviewRead } from './conversation-overview';
import { useToastScope } from './toast-scope';

type Props = {
  thread: ThreadSummary | null;
  history: readonly ThreadListItem[] | null;
  panel: PanelStore;
  chat: boolean;
  places: HistoryPlacesStore;
  actions: Pick<
    HistoryActions,
    'exportFile' | 'importFile' | 'copyLink' | 'rename'
  >;
  overview: OverviewRead | null;
  find: () => void;
  openArchive: () => void;
  newChat: () => void;
  focusComposer: () => void;
  openById: (id: string) => Promise<void>;
  openMatch: (match: ConversationMatch) => void;
  setArchived: (id: string, archived: boolean) => Promise<void>;
  togglePanel: () => void;
};
export function DesktopPalette(props: Props) {
  const t = useTranslations('shell.palette');
  const apple = useApplePlatform();
  useSidebarShortcut(useSidebar().toggleSidebar);
  const [dialog, setDialog] = useState<'palette' | 'shortcuts' | null>(null);
  const [step, setStep] = useState<PaletteStep | null>(null);
  const close = () => {
    setDialog(null);
    setStep(null);
  };
  useShellShortcuts((shortcut) => {
    switch (shortcut) {
      case 'palette':
        setDialog('palette');
        break;
      case 'shortcuts':
        setDialog('shortcuts');
        break;
      case 'new-chat':
        props.newChat();
        break;
      case 'find-in-conversation':
        if (!props.thread) return false;
        props.find();
        break;
      case 'composer':
        if (!props.chat) return false;
        props.focusComposer();
        break;
      case 'previous-tab':
      case 'next-tab':
        if (!props.chat) return false;
        props.panel.selectAdjacent(shortcut === 'next-tab' ? 1 : -1);
        break;
      case 'previous-thread':
      case 'next-thread': {
        const groups = groupThreads(
          (props.history ?? []).map((row) => ({
            remoteId: row.id,
            activityAt: Date.parse(row.updatedAt),
          })),
          props.places.getState(),
          new Date(),
        );
        const target = adjacentThread(
          groups,
          props.thread?.id,
          shortcut === 'next-thread' ? 'next' : 'previous',
          false,
        );
        if (target?.kind === 'open') void props.openById(target.remoteId);
        break;
      }
    }
  });
  return (
    <>
      <TooltipIconButton
        aria-label={t('title')}
        tooltip={t('title') + ' · ' + shortcutLabel('palette', apple)}
        className="size-7 touch:size-9"
        onClick={() => setDialog('palette')}
      >
        <CommandIcon />
      </TooltipIconButton>
      <PaletteDialog
        open={dialog === 'palette'}
        close={close}
        back={step === null ? undefined : () => setStep(null)}
      >
        {(run) => (
          <DesktopPaletteBody
            {...props}
            step={step}
            setStep={setStep}
            run={run}
            shortcuts={() => setDialog('shortcuts')}
          />
        )}
      </PaletteDialog>
      <ShortcutHelp open={dialog === 'shortcuts'} closeShellDialog={close} />
    </>
  );
}
function DesktopPaletteBody({
  step,
  setStep,
  run,
  shortcuts,
  thread,
  places,
  panel,
  overview,
  actions,
  ...props
}: Props & {
  step: PaletteStep | null;
  setStep: (step: PaletteStep | null) => void;
  run: (action: () => void) => void;
  shortcuts: () => void;
}) {
  const t = useTranslations('shell');
  const toasterId = useToastScope();
  const [store] = useState(() => createSearchStore({ api: window.desktop }));
  const search = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => store.clear, [store]);
  const sidebar = useSidebar();
  const saved = useSyncExternalStore(places.subscribe, places.getState);
  const workspace = useSyncExternalStore(panel.subscribe, panel.getState);
  const id = thread?.id ?? null;
  const sectionId =
    saved.sections.find(
      (section) => id !== null && section.threadIds.includes(id),
    )?.id ?? null;
  const docs = useThreadDocuments(id);
  const views = desktopPanelViews(!!docs.data?.documents.length);
  const groups = chatPaletteGroups({
    thread: thread
      ? {
          archived: thread.archivedAt !== null,
          pinned: saved.pinned.includes(thread.id),
          compactable: overview?.compact !== undefined,
        }
      : null,
    panel: props.chat
      ? {
          open: workspace.open,
          views: views.map((tab) => tab.kind),
          hasClosedTab: panel.hasClosedTab(),
        }
      : null,
    sidebarOpen: sidebar.isMobile ? sidebar.openMobile : sidebar.open,
  });
  const nameOf = (command: ChatPaletteCommand) => {
    if (command.kind !== 'view') return t(`palette.commands.${command.kind}`);
    switch (command.view) {
      case 'outline':
      case 'documents':
      case 'files':
        return t(`panel.views.${command.view}`);
      default:
        return command.view;
    }
  };
  const [stepText, setText] = useState('');
  const [nameError, setError] = useState(false);
  const go = (next: PaletteStep | null) => {
    setStep(next);
    setText(next === 'rename' ? (thread?.title ?? '') : '');
    setError(false);
  };
  function command(item: ChatPaletteCommand) {
    switch (item.kind) {
      case 'pin':
      case 'unpin':
        if (id)
          void places.place(id, {
            place: item.kind === 'pin' ? 'pinned' : 'dates',
          });
        break;
      case 'archive':
      case 'restore':
        if (id)
          void props
            .setArchived(id, item.kind === 'archive')
            .catch(() =>
              toast.error(
                t(
                  item.kind === 'archive'
                    ? 'thread.archiveFailed'
                    : 'thread.restoreFailed',
                ),
                { toasterId },
              ),
            );
        break;
      case 'export':
        if (thread) void actions.exportFile(thread.id, thread.title);
        break;
      case 'copy-link':
        if (id) void actions.copyLink(id);
        break;
      case 'compact':
        void overview?.compact?.();
        break;
      case 'find-in-conversation':
        props.find();
        break;
      case 'new-chat':
        props.newChat();
        break;
      case 'import':
        void actions.importFile();
        break;
      case 'open-archive':
        props.openArchive();
        break;
      case 'collapse-list':
      case 'expand-list':
        sidebar.toggleSidebar();
        break;
      case 'open-panel':
      case 'hide-panel':
        props.togglePanel();
        break;
      case 'reopen-tab':
        panel.reopenClosed();
        break;
      case 'view': {
        const tab = views.find((view) => view.kind === item.view);
        if (tab) panel.open(id, tab);
        break;
      }
      case 'shortcuts':
        shortcuts();
        break;
    }
  }
  function choose(option: PaletteChoice<ChatPaletteCommand>) {
    switch (option.kind) {
      case 'command': {
        const item = option.command;
        if (item.kind === 'move' || item.kind === 'rename') go(item.kind);
        else run(() => command(item));
        break;
      }
      case 'match':
        run(() => props.openMatch(option.match));
        break;
      case 'retry':
        store.retry();
        break;
      case 'new-section':
        go('section-name');
        break;
      case 'remove-from-section':
        if (id) run(() => void places.place(id, { place: 'dates' }));
        break;
      case 'section':
        if (id)
          run(
            () =>
              void places.place(id, {
                place: 'section',
                sectionId: option.sectionId,
              }),
          );
        break;
      case 'save': {
        const name = stepText.trim();
        if (!name) {
          setError(true);
          return;
        }
        if (id)
          run(() => {
            if (step === 'rename') void actions.rename(id, name);
            else void places.createSectionWith(id, name);
          });
        break;
      }
    }
  }
  return (
    <PaletteList
      shown={filterPaletteGroups(groups, search.query, nameOf)}
      search={search}
      searching={step === null && isSearchActive(search)}
      step={step}
      stepText={stepText}
      inputValue={step === null ? search.query : stepText}
      onInputValue={(value) => {
        if (step === null) store.setQuery(value);
        else {
          setText(value);
          if (value.trim()) setError(false);
        }
      }}
      goBack={() => go(step === 'section-name' ? 'move' : null)}
      nameError={nameError}
      sections={saved.sections}
      sectionId={sectionId}
      nameOf={nameOf}
      commandKey={(command) =>
        command.kind === 'view' ? 'view:' + command.view : command.kind
      }
      iconOf={chatCommandIcon}
      choose={choose}
    />
  );
}
