import { DesktopPalette } from './palette';
import {
  useEffect,
  useState,
  useCallback,
  useRef,
  useLayoutEffect,
} from 'react';
import { toast } from 'sonner';
import { useModels } from './use-models';
import { useHistory } from './use-history';
import { useTranslations } from 'use-intl';
import {
  ArchiveIcon,
  BellIcon,
  Menu,
  MessageSquare,
  Plus,
  PanelRightIcon,
  X,
} from 'lucide-react';
import {
  ConversationFind,
  ConversationFindButton,
  isApplePlatform,
  openConversationFind,
  shortcutLabel,
  ModelSearchAnnouncer,
  NotificationBell,
  HistorySelectionProvider,
  NotificationCentreView,
  pageColumn,
  Tooltip,
  Toaster,
  TooltipContent,
  TooltipIconButton,
  TooltipTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  NavRail,
  RAIL_BUTTON,
  RailUserMenu,
  ShellHeader,
  Sidebar,
  WorkspaceLayout,
  SidebarProvider,
  SidebarToggle,
  useSidebar,
  useResource,
  cn,
} from '@overture-os/ui';
import {
  createSearchStore,
  createPanelStore,
  WORKSPACE_ID,
  threadRefusal,
  type PanelStore,
} from '@overture-os/client';
import { logger } from './logger';
import { ConversationPanel, ThreadForksMenu } from './conversation-panel';
import type {
  CurrentUser,
  ThreadSummary,
  ConversationMatch,
} from '@overture-os/contracts';
import { Chat, type BesideDraft } from './chat';
import { isHeld, leaveThenGo, useDocumentPlatform } from '@overture-os/ui';
import { tabKey } from '@overture-os/client';
import { ToastScope } from './toast-scope';
import {
  DocumentProvider,
  ThreadDocumentsScope,
} from './conversation-documents';
import type { OverviewRead } from './conversation-overview';
import { DesktopConnectContext, useDesktopConnect } from './connect-card';
import { BesideConversation } from './beside-conversation';
import { Archive } from './archive';
import { ChatSidebar, useThreadTitle } from './chat-sidebar';
import { SelectedMessageDialog } from './selected-message-dialog';
import { useHistoryActions } from './history-actions';
import {
  isMessageMatch,
  useConversationFind,
  type FeedTarget,
  type ChatTarget,
} from './search';

const ARCHIVE = 'archive';
const NOTIFICATIONS = 'notifications';
type Tab = {
  key: string;
  target: FeedTarget;
} & (
  | {
      kind: 'chat';
      thread: ThreadSummary | null;
      panel: PanelStore;
      besideDrafts: Map<string, BesideDraft>;
    }
  | { kind: 'archive'; thread: null }
  | { kind: 'notifications'; thread: null }
  | { kind: 'deleted'; thread: null }
);
/** Panel tabs live in this workspace's memory only, so they are gone with the employee's session. */
function createPanels() {
  const saved = new Map<string, string>();
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => {
      saved.set(key, value);
    },
  };
  return () => createPanelStore({ logger, storage: () => storage });
}

type WorkspaceProps = { user: CurrentUser; connected: boolean };

export function Workspace(props: WorkspaceProps) {
  const t = useTranslations('announce');
  const [toasterId] = useState(() => crypto.randomUUID());
  const [count, announce] = useState<number>();
  return (
    <SidebarProvider className="text-ui">
      <ModelSearchAnnouncer value={announce}>
        <ToastScope value={toasterId}>
          <DocumentProvider>
            <WorkspaceTabs {...props} toasterId={toasterId} />
          </DocumentProvider>
        </ToastScope>
        <div role="status" className="sr-only">
          {count !== undefined &&
            (count > 0 ? t('modelsFound', { count }) : t('modelsNotFound'))}
        </div>
      </ModelSearchAnnouncer>
    </SidebarProvider>
  );
}

function WorkspaceTabs({
  user,
  connected,
  toasterId,
}: WorkspaceProps & { toasterId: string }) {
  const t = useTranslations('shell');
  const common = useTranslations('common');
  const announce = useTranslations('announce');
  const notificationText = useTranslations('notificationCentre');
  const threadTitle = useThreadTitle();
  const { leaveGuard, editDrafts } = useDocumentPlatform();
  const models = useModels(connected);
  const [overview, setOverview] = useState<OverviewRead | null>(null);
  const [search] = useState(() => createSearchStore({ api: window.desktop }));
  useEffect(() => search.clear, [search]);
  const [knownBeside, setKnownBeside] = useState(
    new Map<string, ThreadSummary>(),
  );
  const [besideTarget, setBesideTarget] = useState<{
    owner: string;
    id: string;
    target: ChatTarget;
  }>();
  const [archiveRevision, setArchiveRevision] = useState(0);
  const [selectionDraft, setSelectionDraft] = useState('');
  const [openFailed, setOpenFailed] = useState(false);
  const pending = useRef<{ threadId: string } | null>(null);
  const [createPanel] = useState(createPanels);
  const newTab = (thread: ThreadSummary | null): Tab => ({
    key: crypto.randomUUID(),
    kind: 'chat',
    panel: createPanel(),
    besideDrafts: new Map(),
    thread,
    target: null,
  });
  const [tabs, setTabs] = useState(() => [newTab(null)]);
  // Opening and closing finish after a request or a question, when the tabs may have changed.
  const latestTabs = useRef(tabs);
  useLayoutEffect(() => {
    latestTabs.current = tabs;
  }, [tabs]);
  const [active, setActive] = useState(tabs[0].key);
  const records = useResource(
    () => (connected ? window.desktop.listRecords() : Promise.resolve([])),
    `${user.id}:${connected}:${active}`,
    'desktop-library',
  );
  const {
    open: expanded,
    openMobile,
    toggleSidebar,
    setOpenMobile,
  } = useSidebar();
  const sidebarLabel = t(expanded ? 'sidebar.hide' : 'sidebar.show');
  const [signOutFailed, setSignOutFailed] = useState(false);
  const signOutError = signOutFailed && (
    <p role="alert" className="px-2 text-destructive text-caption">
      {t('userMenu.signOutFailed')}
    </p>
  );
  const deleted = useCallback((id: string) => {
    if (pending.current?.threadId === id) pending.current = null;
    setTabs((current) =>
      current.map((tab) =>
        tab.thread?.id === id
          ? { key: tab.key, kind: 'deleted', thread: null, target: null }
          : tab,
      ),
    );
  }, []);
  const { history, failed, reload, places, notifications } = useHistory(
    connected,
    deleted,
    search,
    toasterId,
  );
  const listed = new Map(history?.map((thread) => [thread.id, thread]));
  const selected = tabs.find((tab) => tab.key === active);
  const isChat = selected?.kind === 'chat';
  const threadId = connected ? (selected?.thread?.id ?? null) : null;
  const find = useConversationFind(threadId);
  const [closedPanel] = useState(createPanel);
  const panel = selected?.kind === 'chat' ? selected.panel : closedPanel;
  const panelThread =
    selected?.thread && (listed.get(selected.thread.id) ?? selected.thread);
  const panelThreadId = selected?.thread?.id ?? null;
  useLayoutEffect(() => {
    if (isChat) panel.showThread(panelThreadId, active);
  }, [panel, panelThreadId, active, isChat]);
  const match = find.target === undefined ? selected?.target : find.target;
  const agentMatch =
    match && match !== 'composer' && 'agent' in match && match.agent
      ? match
      : null;
  useLayoutEffect(() => {
    if (agentMatch?.agent && agentMatch.threadId === panelThreadId)
      panel.open(
        panelThreadId,
        { kind: 'agent', ...agentMatch.agent },
        null,
        null,
      );
  }, [agentMatch, panel, panelThreadId]);
  useEffect(() => {
    if (!connected || isChat) return;
    void window.desktop.watch(null).catch(() => void reload());
    return () => {
      void window.desktop.unwatch(null);
    };
  }, [connected, isChat, reload]);
  const selectedRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const mobileMenuRef = useRef<HTMLButtonElement>(null);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  function focusConversation() {
    const composer = document.querySelector<HTMLElement>(
      '[data-slot="tabs-content"]:not([hidden]) [data-shell-focus="composer"]',
    );
    (
      composer ??
      selectedRef.current?.querySelector<HTMLElement>('[role="tab"]')
    )?.focus();
  }

  useEffect(() => {
    const list = listRef.current;
    const tab = selectedRef.current;
    if (!list || !tab) return;
    const observer = new ResizeObserver(() => {
      tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    observer.observe(list);
    observer.observe(tab);
    return () => observer.disconnect();
  }, [active]);

  function select(key: string) {
    pending.current = null;
    setOpenFailed(false);
    setActive(key);
    setOpenMobile(false);
  }

  function open(thread: ThreadSummary | null, target: Tab['target'] = null) {
    const tab =
      thread &&
      latestTabs.current.find((item) => item.thread?.id === thread.id);
    if (tab) {
      setTabs((current) =>
        current.map((item) =>
          item.key === tab.key && item.kind === 'chat'
            ? { ...item, thread, target }
            : item,
        ),
      );
      select(tab.key);
    } else {
      const next = { ...newTab(thread), target };
      setTabs((current) => [...current, next]);
      select(next.key);
    }
  }

  const newChat = () => open(null, 'composer');

  async function openById(
    threadId: string,
    target: Tab['target'] = null,
    onMissing?: () => void,
  ) {
    const request = { threadId };
    pending.current = request;
    setOpenFailed(false);
    try {
      const thread =
        listed.get(threadId) ?? (await window.desktop.getThread(threadId));
      if (pending.current === request) open(thread, target);
    } catch (error) {
      if (pending.current !== request) return;
      if (threadRefusal(error)?.code === 'THREAD_NOT_FOUND') {
        deleted(threadId);
        onMissing?.();
        void reload();
        toast(t('thread.deleted'), { toasterId });
      } else setOpenFailed(true);
    }
  }

  function openMatch(match: ConversationMatch, onMissing?: () => void) {
    if (find.store.getState().threadId !== null) find.store.scope(null);
    return openById(
      match.threadId,
      isMessageMatch(match) ? match : null,
      onMissing,
    );
  }

  function openPage(kind: typeof ARCHIVE | typeof NOTIFICATIONS) {
    if (!tabs.some((tab) => tab.key === kind))
      setTabs((current) => [
        ...current,
        { key: kind, kind, thread: null, target: null },
      ]);
    select(kind);
  }

  function close(key: string) {
    const tab = tabs.find((item) => item.key === key);
    const documents =
      tab?.kind === 'chat'
        ? tab.panel
            .getState()
            .tabs.filter((item) => item.kind === 'document')
            .map(tabKey)
        : [];
    const discard = async () => {
      for (const id of documents) {
        if (
          isHeld(leaveGuard.getState(), id) &&
          !(await leaveGuard.confirmLeave(id))
        )
          return;
      }
      for (const id of documents) editDrafts.dropCancelled(id);
      closeTab(key);
    };
    void discard();
  }

  function closeTab(key: string) {
    const before = latestTabs.current;
    const index = before.findIndex((tab) => tab.key === key);
    const closed = before[index];
    if (closed?.thread) {
      desktopConnect.cancelThread(closed.thread.id);
      if (pending.current?.threadId === closed.thread.id)
        pending.current = null;
    }
    const blank = newTab(null);
    setTabs((current) => {
      const others = current.filter((tab) => tab.key !== key);
      return others.length > 0 ? others : [blank];
    });
    const next = before[index + 1] ?? before[index - 1] ?? blank;
    setActive((current) => (current === key ? next.key : current));
  }

  const update = useCallback((key: string, thread: ThreadSummary) => {
    setTabs((current) =>
      current.map((tab) =>
        tab.key === key && tab.kind === 'chat' ? { ...tab, thread } : tab,
      ),
    );
  }, []);

  useEffect(
    () => () => {
      toast.dismiss();
    },
    [],
  );
  const actions = useHistoryActions(
    toasterId,
    reload,
    (thread) => open(thread, 'composer'),
    deleted,
    changeArchive,
    () => setArchiveRevision((value) => value + 1),
  );

  const rememberBeside = useCallback((thread: ThreadSummary) => {
    setKnownBeside((current) =>
      current.get(thread.id) === thread
        ? current
        : new Map(current).set(thread.id, thread),
    );
  }, []);
  function beside(
    owner: Extract<Tab, { kind: 'chat' }>,
    id: string,
    opener: HTMLElement | null,
    focus: 'pill' | 'beside-composer',
    target: ChatTarget = null,
  ) {
    if (owner.thread?.id === id) return;
    setOpenMobile(false);
    setBesideTarget({ owner: owner.key, id, target });
    owner.panel.open(
      owner.panel.getState().threadId,
      { kind: 'beside', threadId: id },
      opener,
      focus,
    );
    toast(announce('besideOpened'), { toasterId });
  }

  const desktopConnect = useDesktopConnect(openById);
  const sharedChat = {
    models,
    records,
    user,
    history,
    reloadHistory: reload,
    setArchived,
  };
  async function changeArchive(id: string, archived: boolean) {
    await window.desktop.setThreadArchived(id, archived);
    const archivedAt = archived ? new Date().toISOString() : null;
    setTabs((current) =>
      current.map((tab) =>
        tab.kind === 'chat' && tab.thread?.id === id
          ? { ...tab, thread: { ...tab.thread, archivedAt } }
          : tab,
      ),
    );
  }

  async function setArchived(id: string, archived: boolean) {
    await changeArchive(id, archived);
    // A restore from the archive itself refreshes its rows and moves focus.
    if (archived || active !== ARCHIVE)
      setArchiveRevision((value) => value + 1);
    void reload();
  }

  const workspace = (
    <DesktopConnectContext value={desktopConnect}>
      <HistorySelectionProvider
        focusFallback={() =>
          mobileMenuRef.current?.getClientRects().length
            ? mobileMenuRef.current
            : sidebarToggleRef.current
        }
        renderMessage={(props) => (
          <SelectedMessageDialog
            {...props}
            draft={selectionDraft}
            onDraftChange={setSelectionDraft}
            toasterId={toasterId}
            reload={reload}
          />
        )}
      >
        <Sidebar
          id="history-sidebar"
          labels={{
            history: common('chatHistory'),
            close: common('closeMenu'),
            resize: common('resizeSidebar'),
          }}
          rail={
            <NavRail
              label="Overture OS"
              actions={
                <NotificationBell
                  store={notifications}
                  current={active === NOTIFICATIONS}
                  variant="rail"
                  onOpen={() => openPage(NOTIFICATIONS)}
                />
              }
              toggle={
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <SidebarToggle
                        ref={sidebarToggleRef}
                        aria-label={sidebarLabel}
                        aria-controls="history-sidebar"
                      />
                    }
                  />
                  <TooltipContent side="bottom">{sidebarLabel}</TooltipContent>
                </Tooltip>
              }
              profile={
                <RailUserMenu
                  user={user}
                  triggerClassName={RAIL_BUTTON}
                  onSignOut={() =>
                    leaveThenGo(leaveGuard, () => {
                      setSignOutFailed(false);
                      void window.desktop
                        .signOut()
                        .catch(() => setSignOutFailed(true));
                    })
                  }
                />
              }
            >
              <img
                src="./assets/icon.png"
                className="mt-2.5 size-(--rail-button) rounded-[22%]"
                alt="Overture OS"
              />
            </NavRail>
          }
        >
          <ChatSidebar
            actions={actions}
            search={search}
            openMatch={(match) => void openMatch(match)}
            archive={active === ARCHIVE}
            openArchive={() => openPage(ARCHIVE)}
            setArchived={setArchived}
            history={history}
            places={places}
            toasterId={toasterId}
            defaultLevel={user.notificationLevel}
            focusConversation={focusConversation}
            openBeside={
              selected?.kind === 'chat'
                ? (id, opener) => beside(selected, id, opener, 'pill')
                : undefined
            }
            selectedId={selected?.thread?.id}
            failed={failed}
            reload={reload}
            open={open}
          />
          {openMobile && signOutError}
        </Sidebar>
      </HistorySelectionProvider>
      <WorkspaceLayout
        workspaceAllowed={isChat}
        panel={panel}
        renderPanel={(hide) => (
          <ConversationPanel
            connected={connected}
            agentTarget={agentMatch}
            overview={overview?.threadId === panelThread?.id ? overview : null}
            openById={openById}
            panel={panel}
            thread={panelThread ?? null}
            hide={hide}
            besideTitle={(id) =>
              (listed.get(id) ?? knownBeside.get(id))?.title ??
              t('panel.beside.untitled')
            }
            renderBeside={(id, close) =>
              selected?.kind === 'chat' && (
                <BesideConversation
                  key={id}
                  id={id}
                  known={listed.get(id) ?? knownBeside.get(id)}
                  drafts={selected.besideDrafts}
                  remember={rememberBeside}
                  close={close}
                  open={open}
                  renderChat={(thread, draft, onDeleted, onUpdate) => (
                    <Chat
                      {...sharedChat}
                      thread={thread}
                      active={connected}
                      openPanelTab={(tab, opener) =>
                        selected.panel.open(
                          selected.thread?.id ?? null,
                          tab,
                          opener,
                        )
                      }
                      besideDraft={draft}
                      target={
                        besideTarget?.owner === selected.key &&
                        besideTarget.id === id
                          ? besideTarget.target
                          : null
                      }
                      deleted={() => {
                        onDeleted();
                        deleted(id);
                      }}
                      update={onUpdate}
                      fork={(source, body) =>
                        actions.fork(source, body, (branch) => {
                          rememberBeside(branch);
                          beside(
                            selected,
                            branch.id,
                            null,
                            'beside-composer',
                            'composer',
                          );
                        })
                      }
                      openThread={async (other, target) =>
                        beside(
                          selected,
                          other,
                          null,
                          'beside-composer',
                          target ?? 'composer',
                        )
                      }
                    />
                  )}
                />
              )
            }
            openThread={(thread) => open(thread)}
            showMessage={(seq, focus) => {
              if (find.store.getState().threadId !== null)
                find.store.scope(null);
              setTabs((current) =>
                current.map((tab) =>
                  tab.key === active ? { ...tab, target: { seq, focus } } : tab,
                ),
              );
            }}
          />
        )}
      >
        {(panelOpen, togglePanel) => (
          <>
            {!openMobile && signOutError}
            {openFailed && (
              <p role="alert" className="px-4 py-2 text-destructive">
                {t('notice.loadError.title')}.{' '}
                {t('notice.loadError.description')}
              </p>
            )}
            <Tabs
              value={active}
              onValueChange={(value) => select(String(value))}
              className="min-h-0 flex-1 gap-0 overflow-hidden"
            >
              <ShellHeader className="h-(--chrome-height) flex-nowrap">
                <TooltipIconButton
                  className="size-7 touch:size-9 md:hidden"
                  tooltip={t('sidebar.show')}
                  aria-label={t('sidebar.show')}
                  ref={mobileMenuRef}
                  aria-controls="history-sidebar"
                  aria-haspopup="dialog"
                  onClick={toggleSidebar}
                >
                  <Menu />
                </TooltipIconButton>
                <TabsList
                  ref={listRef}
                  aria-label={t('tabs.label')}
                  variant="pill"
                  className="min-w-0 overflow-x-auto [scrollbar-width:none]"
                >
                  {tabs.map((tab) => {
                    const name =
                      tab.kind === 'archive'
                        ? t('page.archive')
                        : tab.kind === 'notifications'
                          ? notificationText('title')
                          : tab.kind === 'deleted'
                            ? t('thread.deleted')
                            : threadTitle(
                                tab.thread &&
                                  (listed.get(tab.thread.id) ?? tab.thread),
                              );
                    const closeLabel = t('tabs.close', { title: name });
                    return (
                      <div
                        key={tab.key}
                        ref={tab.key === active ? selectedRef : null}
                        className={cn(
                          'flex h-7 min-w-24 max-w-full items-center rounded-md pr-0.5 hover:bg-state-hover',
                          tab.key === active &&
                            'bg-state-active text-foreground',
                        )}
                      >
                        <TabsTrigger
                          value={tab.key}
                          title={name}
                          className="min-w-0 shrink!"
                        >
                          {tab.key === ARCHIVE ? (
                            <ArchiveIcon />
                          ) : tab.kind === 'notifications' ? (
                            <BellIcon />
                          ) : (
                            <MessageSquare />
                          )}
                          <span>{name}</span>
                        </TabsTrigger>
                        <TooltipIconButton
                          className="size-7 touch:size-9"
                          tooltip={closeLabel}
                          aria-label={closeLabel}
                          onClick={() => close(tab.key)}
                        >
                          <X className="size-3.5" />
                        </TooltipIconButton>
                      </div>
                    );
                  })}
                </TabsList>
                {panelThread && connected && panelThread.forkCount > 0 && (
                  <ThreadForksMenu thread={panelThread} openThread={open} />
                )}
                {connected && (
                  <DesktopPalette
                    thread={panelThread ?? null}
                    history={history}
                    panel={panel}
                    chat={isChat}
                    places={places}
                    actions={actions}
                    overview={overview?.threadId === threadId ? overview : null}
                    find={() => {
                      if (threadId) openConversationFind(find.store, threadId);
                    }}
                    openArchive={() => openPage(ARCHIVE)}
                    newChat={newChat}
                    focusComposer={focusConversation}
                    openById={openById}
                    openMatch={openMatch}
                    setArchived={setArchived}
                    togglePanel={togglePanel}
                  />
                )}
                {threadId && (
                  <ConversationFindButton
                    shortcut={shortcutLabel(
                      'find-in-conversation',
                      isApplePlatform(navigator),
                    )}
                    onClick={() => openConversationFind(find.store, threadId)}
                  />
                )}
                {isChat && connected && (
                  <TooltipIconButton
                    tooltip={t(panelOpen ? 'panel.hide' : 'panel.open')}
                    aria-expanded={panelOpen}
                    aria-controls={panelOpen ? WORKSPACE_ID : undefined}
                    data-shell-focus="workspace-toggle"
                    className="size-7 touch:size-9"
                    onClick={togglePanel}
                  >
                    <PanelRightIcon aria-hidden />
                  </TooltipIconButton>
                )}
                <NotificationBell
                  store={notifications}
                  current={active === NOTIFICATIONS}
                  variant="header"
                  onOpen={() => openPage(NOTIFICATIONS)}
                />
                <TooltipIconButton
                  className="size-7 touch:size-9"
                  aria-label={t('tabs.newChat')}
                  tooltip={t('sidebar.newChat')}
                  onClick={newChat}
                >
                  <Plus />
                </TooltipIconButton>
              </ShellHeader>
              <ConversationFind
                store={find.store}
                threadId={threadId}
                focusFallback={focusConversation}
              />
              {tabs.map((tab) => (
                <TabsContent
                  key={tab.key}
                  value={tab.key}
                  keepMounted
                  className="flex min-h-0 flex-col"
                >
                  {tab.kind === 'archive' ? (
                    active === ARCHIVE &&
                    connected && (
                      <Archive
                        revision={archiveRevision}
                        actions={actions}
                        open={open}
                        openMatch={openMatch}
                        setArchived={setArchived}
                      />
                    )
                  ) : tab.kind === 'notifications' ? (
                    active === NOTIFICATIONS &&
                    connected && (
                      <div
                        data-slot="page-scroller"
                        className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
                      >
                        <div
                          className={
                            pageColumn('wide') +
                            ' flex min-h-full flex-col pt-2 pb-8'
                          }
                        >
                          <NotificationCentreView
                            store={notifications}
                            toasterId={toasterId}
                            renderThreadLink={(thread, props) => (
                              <button
                                type="button"
                                {...props}
                                onClick={() => open(thread)}
                              />
                            )}
                          />
                        </div>
                      </div>
                    )
                  ) : tab.kind === 'deleted' ? (
                    <p role="status" className="p-4 text-muted-foreground">
                      {t('thread.deleted')}
                    </p>
                  ) : (
                    <Chat
                      {...sharedChat}
                      onOverview={setOverview}
                      openPanelTab={(view, opener) =>
                        tab.panel.open(tab.thread?.id ?? null, view, opener)
                      }
                      askAside={
                        tab.thread
                          ? (seq, quote, opener) =>
                              actions.fork(
                                tab.thread!.id,
                                { throughSeq: seq },
                                (branch) => {
                                  tab.besideDrafts.set(branch.id, {
                                    input: '',
                                    quote,
                                  });
                                  rememberBeside(branch);
                                  beside(
                                    tab,
                                    branch.id,
                                    opener,
                                    'beside-composer',
                                    'composer',
                                  );
                                },
                              )
                          : undefined
                      }
                      fork={actions.fork}
                      openThread={openById}
                      deleted={deleted}
                      target={
                        tab.key === active
                          ? agentMatch
                            ? null
                            : (match ?? null)
                          : tab.target
                      }
                      thread={tab.thread}
                      update={(thread) => update(tab.key, thread)}
                      active={active === tab.key && connected}
                    />
                  )}
                </TabsContent>
              ))}
            </Tabs>
          </>
        )}
      </WorkspaceLayout>
      <Toaster id={toasterId} />
    </DesktopConnectContext>
  );
  return (
    <ThreadDocumentsScope threadId={threadId}>{workspace}</ThreadDocumentsScope>
  );
}
