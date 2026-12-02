'use client';

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { Combobox } from '@base-ui/react/combobox';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { useAui, useAuiState } from '@assistant-ui/react';
import type { ConversationMatch } from '@overture-os/contracts';
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  FileDownIcon,
  FileUpIcon,
  FolderInputIcon,
  FolderMinusIcon,
  FolderPlusIcon,
  KeyboardIcon,
  LinkIcon,
  PanelLeftIcon,
  PanelLeftOpenIcon,
  PanelRightIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  SearchIcon,
  SquarePenIcon,
  SquareStackIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { useAdminTitles } from '@/components/admin-header';
import { useSidebar } from '@/components/ui/sidebar';
import { DIALOG_OVERLAY } from '@/components/ui/dialog';
import {
  FeedProvider,
  useFeedSelector,
} from '@/features/chat/feed/feed-context';
import type { FeedStore } from '@/features/chat/feed/feed-store';
import { useThreadDocuments } from '@/features/chat/cards/notepad-document';
import { isSearchActive } from '@/features/search/search-store';
import { matchHref, useMatchText } from '@/features/search/search-result';
import { useCopyThreadLink } from '@/features/shell/history/thread-history-item';
import { useExportThread } from '@/features/shell/history/export-thread';
import {
  useArchivedNotice,
  useArchiveThread,
} from '@/features/shell/history/use-archive-thread';
import { useRestoreFromArchive } from '@/features/shell/history/use-restore-from-archive';
import { useNow } from '@/features/shell/use-now';
import { menuViews } from '@/features/shell/workspace/panel-tabs';
import type { PanelTab } from '@/features/shell/workspace/panel-store';
import {
  selectRun,
  type ChatTasks,
} from '@/features/shell/workspace/schema-panel';
import { matchShortcut } from '@/lib/keyboard-shortcuts';
import { archivePath, parseShellRoute } from '@/lib/shell-route';
import { cn } from '@/lib/utils';
import { useMainViewState } from '../main-view';
import {
  useShellActions,
  useShellDialog,
  useShellServices,
} from '../shell-actions';
import { useAdminRight } from '../use-admin-right';
import {
  commandKey,
  commandShortcut,
  filterGroups,
  foldForMatch,
  goTargetPath,
  paletteGroups,
  type PaletteCommand,
  type PaletteGroupId,
} from './palette-commands';
import { ShortcutKeys, useSpokenShortcut } from './shortcut-keys';

/** The second step of a command (HO-11, «Второй шаг»): a choice of section or a name to type. */
type PaletteStep = 'move' | 'section-name' | 'rename';

/** A row of the palette's list: what choosing it does. */
type PaletteOption =
  | { kind: 'command'; command: PaletteCommand }
  | { kind: 'match'; match: ConversationMatch; position: number }
  | { kind: 'retry' }
  | { kind: 'section'; sectionId: string }
  | { kind: 'new-section' }
  | { kind: 'remove-from-section' }
  | { kind: 'save' };

/** The window (command-palette.md): 560 px, 96 px from the top; below 768 px the full width minus 16 px a side, 16 px down. */
const POPUP =
  'fixed top-24 left-1/2 z-50 flex max-h-[60dvh] w-[560px] max-w-[calc(100%-2rem)] -translate-x-1/2 flex-col overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg duration-(--duration-normal) ease-out data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none max-md:top-4';

const ROW =
  'flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm text-foreground outline-hidden select-none data-highlighted:bg-state-active max-md:h-10 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-subtle-foreground';

const GROUP_LABEL =
  'flex h-7 items-center px-2 text-xs font-medium text-muted-foreground';

const COMMAND_ICONS: Readonly<
  Record<Exclude<PaletteCommand['kind'], 'view' | 'go'>, LucideIcon>
> = {
  pin: PinIcon,
  unpin: PinOffIcon,
  move: FolderInputIcon,
  archive: ArchiveIcon,
  restore: ArchiveRestoreIcon,
  rename: PencilIcon,
  export: FileDownIcon,
  'copy-link': LinkIcon,
  'new-chat': SquarePenIcon,
  import: FileUpIcon,
  'open-archive': ArchiveIcon,
  'collapse-list': PanelLeftIcon,
  'expand-list': PanelLeftOpenIcon,
  'open-panel': PanelRightIcon,
  'hide-panel': PanelRightIcon,
  shortcuts: KeyboardIcon,
};

const iconOf = (command: PaletteCommand): LucideIcon =>
  command.kind === 'view'
    ? SquareStackIcon
    : command.kind === 'go'
      ? ArrowRightIcon
      : COMMAND_ICONS[command.kind];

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
  const t = useTranslations('shell.palette');
  const open = useShellDialog() === 'palette';
  const { closeShellDialog } = useShellActions();
  const { paletteSearch } = useShellServices();
  const [step, setStep] = useState<PaletteStep | null>(null);
  const pending = useRef<(() => void) | null>(null);

  const close = (): void => {
    closeShellDialog();
    setStep(null);
    // The query goes with the window (KD-5).
    paletteSearch.clear();
  };

  const run = (action: () => void): void => {
    pending.current = action;
    close();
  };

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next) return;
        // Esc on a second step goes back to the first (command-palette.md, Accessibility).
        if (details.reason === 'escape-key' && step !== null) {
          setStep(null);
          return;
        }
        close();
      }}
      onOpenChangeComplete={(isOpen) => {
        if (isOpen) return;
        const action = pending.current;
        pending.current = null;
        action?.();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className={DIALOG_OVERLAY} />
        <DialogPrimitive.Popup
          aria-label={t('title')}
          // The shell's shortcuts stand aside while a modal window is open (KD-4); Base UI does not mark it itself.
          aria-modal="true"
          className={POPUP}
          onKeyDown={(event) => {
            // Ctrl/⌘+K is the window's own key to close it (KD-4); the shell's handler leaves it while it is open.
            if (matchShortcut(event.nativeEvent) !== 'palette') return;
            event.preventDefault();
            close();
          }}
        >
          <FeedProvider feed={feed}>
            <PaletteBody
              chatTasks={chatTasks}
              step={step}
              onStep={setStep}
              onRun={run}
            />
          </FeedProvider>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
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
  const actions = useShellActions();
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
  const panelThreadId = useStore(services.panel, (state) => state.threadId);
  const panelOpen = useStore(services.panel, (state) => state.open);
  const documents = useThreadDocuments(panelThreadId);
  const sections = useStore(services.places, (state) => state.sections);
  const pinnedIds = useStore(services.places, (state) => state.pinned);
  const sidebar = useSidebar();
  const admin = useAdminRight() === 'admin';
  const adminTitles = useAdminTitles();
  const spoken = useSpokenShortcut();
  const archiveThread = useArchiveThread();
  const showArchivedNotice = useArchivedNotice();
  const restore = useRestoreFromArchive();
  const copyThreadLink = useCopyThreadLink();
  const exportThread = useExportThread();
  const search = useStore(services.paletteSearch);
  const now = useNow();
  const inputRef = useRef<HTMLInputElement>(null);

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
        : { pinned: pinnedIds.includes(remoteId), archived },
    panel:
      route.kind === 'chat'
        ? { open: panelOpen, views: views.map((view) => view.kind) }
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

  // The first row is chosen on opening and on each step (command-palette.md, States); `Combobox` highlights it only
  // after typing, so the field gets the ↓ it would get from the keyboard. A name step opens with its text selected.
  useEffect(() => {
    const input = inputRef.current;
    if (input === null) return;
    input.dispatchEvent(
      new globalThis.KeyboardEvent('keydown', {
        key: 'ArrowDown',
        bubbles: true,
      }),
    );
    if (step === 'rename' || step === 'section-name') input.select();
  }, [step]);

  const goToStep = (next: PaletteStep | null): void => {
    setStepText(next === 'rename' ? (title ?? '') : '');
    setNameError(false);
    onStep(next);
  };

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
        case 'new-chat':
          actions.newChat();
          return;
        case 'import':
          actions.importFromFile();
          return;
        case 'open-archive':
          actions.leaveTo(archivePath());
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
        case 'view': {
          const tab = views.find((view) => view.kind === command.view);
          if (tab !== undefined) services.panel.open(panelThreadId, tab);
          return;
        }
        case 'go':
          actions.leaveTo(goTargetPath(command.target));
          return;
        default:
          return;
      }
    });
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

  const choose = (option: PaletteOption): void => {
    const thread = remoteId;
    switch (option.kind) {
      case 'command':
        runCommand(option.command);
        return;
      case 'match': {
        const { match, position } = option;
        onRun(() => {
          services.paletteSearch.open(match, position);
          actions.leaveTo(matchHref(match));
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

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (
      event.key === 'Backspace' &&
      step !== null &&
      event.currentTarget.value === ''
    ) {
      event.preventDefault();
      goToStep(step === 'section-name' ? 'move' : null);
    }
  };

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

  const placeholder =
    step === null
      ? t('palette.placeholder')
      : step === 'move'
        ? t('palette.steps.findSection')
        : step === 'section-name'
          ? t('palette.steps.sectionName')
          : t('palette.steps.conversationName');

  const stepTitle =
    step === 'move'
      ? t('palette.commands.move')
      : step === 'section-name'
        ? t('palette.steps.newSection')
        : step === 'rename'
          ? t('palette.commands.rename')
          : null;

  const list = (): ReactNode => {
    if (step === 'move') {
      const folded = foldForMatch(stepText.trim());
      const matching = sections.filter((section) =>
        foldForMatch(section.name).includes(folded),
      );
      return (
        <>
          {matching.map((section) => (
            <Combobox.Item
              key={section.id}
              value={{ kind: 'section', sectionId: section.id }}
              className={ROW}
            >
              <span className="min-w-0 flex-1 truncate">{section.name}</span>
              {section.id === sectionId && (
                <CheckIcon aria-hidden className="size-4 text-foreground" />
              )}
            </Combobox.Item>
          ))}
          <Combobox.Item value={{ kind: 'new-section' }} className={ROW}>
            <FolderPlusIcon aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              {t('palette.steps.newSection')}
            </span>
          </Combobox.Item>
          {sectionId !== null && (
            <Combobox.Item
              value={{ kind: 'remove-from-section' }}
              className={ROW}
            >
              <FolderMinusIcon aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                {t('palette.steps.removeFromSection')}
              </span>
            </Combobox.Item>
          )}
        </>
      );
    }
    if (step !== null)
      return (
        <Combobox.Item value={{ kind: 'save' }} className={ROW}>
          <CheckIcon aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            {t(
              step === 'rename'
                ? 'palette.steps.saveName'
                : 'palette.steps.createSection',
            )}
          </span>
        </Combobox.Item>
      );

    const nothing =
      shown.length === 0 &&
      (!searching ||
        (search.status === 'ready' && search.matches.length === 0));
    if (nothing)
      return (
        <p className="flex h-16 items-center justify-center text-xs text-muted-foreground">
          {t('palette.nothingFound')}
        </p>
      );
    return (
      <>
        {shown.map((group) => (
          <Combobox.Group key={group.id}>
            <Combobox.GroupLabel className={GROUP_LABEL}>
              {t(`palette.groups.${group.id satisfies PaletteGroupId}`)}
            </Combobox.GroupLabel>
            {group.commands.map((command) => {
              const Icon = iconOf(command);
              const name = nameOf(command);
              const shortcut = commandShortcut(command);
              return (
                <Combobox.Item
                  key={commandKey(command)}
                  value={{ kind: 'command', command }}
                  aria-label={
                    shortcut === null
                      ? name
                      : t('palette.commandName', {
                          name,
                          shortcut: spoken(shortcut),
                        })
                  }
                  className={ROW}
                >
                  <Icon aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  {shortcut !== null && <ShortcutKeys shortcut={shortcut} />}
                </Combobox.Item>
              );
            })}
          </Combobox.Group>
        ))}
        {searching && (
          <Combobox.Group>
            <Combobox.GroupLabel className={GROUP_LABEL}>
              {t('palette.groups.conversations')}
            </Combobox.GroupLabel>
            {search.status === 'failed' ? (
              <>
                <p className="flex h-8 items-center px-2 text-xs text-muted-foreground">
                  {t('palette.searchFailed')}
                </p>
                <Combobox.Item value={{ kind: 'retry' }} className={ROW}>
                  <span className="min-w-0 flex-1 truncate">
                    {t('palette.retry')}
                  </span>
                </Combobox.Item>
              </>
            ) : search.matches.length === 0 ? (
              search.status === 'loading' && (
                <p className="flex h-8 items-center px-2 text-xs text-muted-foreground">
                  {t('palette.searching')}
                </p>
              )
            ) : (
              search.matches.map((match, index) => (
                <PaletteMatch
                  key={`${match.threadId}:${match.place}:${match.seq ?? match.callId ?? ''}:${match.agent?.agentId ?? ''}`}
                  match={match}
                  position={index + 1}
                  now={now}
                />
              ))
            )}
          </Combobox.Group>
        )}
      </>
    );
  };

  return (
    <Combobox.Root
      inline
      open
      value={null}
      onValueChange={(option: PaletteOption | null) => {
        if (option !== null) choose(option);
      }}
      inputValue={inputValue}
      onInputValueChange={(value, details) => {
        // Choosing a row would put its label in the field; only typing changes it.
        if (
          details.reason === 'input-change' ||
          details.reason === 'input-clear'
        )
          onInputValue(value);
      }}
      filter={null}
      autoHighlight
      itemToStringLabel={() => ''}
    >
      {stepTitle !== null && (
        <div className="flex h-7 shrink-0 items-center gap-1 px-2 text-xs text-muted-foreground">
          <button
            type="button"
            aria-label={t('palette.back')}
            className="flex size-6 items-center justify-center rounded-md hover:bg-state-hover focus-inset"
            onClick={() => goToStep(step === 'section-name' ? 'move' : null)}
          >
            <ArrowLeftIcon aria-hidden className="size-3.5" />
          </button>
          <span className="min-w-0 truncate">{stepTitle}</span>
        </div>
      )}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
        <SearchIcon
          aria-hidden
          className="size-4 shrink-0 text-subtle-foreground"
        />
        <Combobox.Input
          ref={inputRef}
          placeholder={placeholder}
          aria-label={placeholder}
          aria-invalid={nameError || undefined}
          onKeyDown={onInputKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-hidden placeholder:text-muted-foreground"
        />
        <kbd
          aria-hidden
          className="flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-sm bg-muted px-1 font-sans text-xs text-muted-foreground"
        >
          Esc
        </kbd>
      </div>
      {nameError && (
        <p
          role="alert"
          className="shrink-0 px-3 pt-1.5 text-xs text-destructive"
        >
          {t('section.nameRequired')}
        </p>
      )}
      <Combobox.List className="min-h-0 flex-1 overflow-y-auto p-1">
        {list()}
      </Combobox.List>
    </Combobox.Root>
  );
}

/** A conversation found by the palette's search (search-result.md, «В палитре»): where found and the snippet in one line. */
function PaletteMatch({
  match,
  position,
  now,
}: {
  match: ConversationMatch;
  position: number;
  now: Date;
}) {
  const { title, date, where, name } = useMatchText(match, now);
  const detail = [where, match.snippet?.text]
    .filter((part) => part != null)
    .join(' · ');
  return (
    <Combobox.Item
      value={{ kind: 'match', match, position }}
      aria-label={name}
      className={cn(
        ROW,
        'h-auto min-h-8 flex-col items-stretch gap-0.5 py-1.5',
      )}
    >
      <span className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {date}
        </span>
      </span>
      {detail !== '' && (
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      )}
    </Combobox.Item>
  );
}
