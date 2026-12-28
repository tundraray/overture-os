import {
  Activity,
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
  cn,
} from '@overture-os/ui';
import {
  createSearchStore,
  createPanelStore,
  WORKSPACE_ID,
  threadRefusal,
  type PanelStore,
} from '@overture-os/client';
import { createLogger, consoleSink } from '@overture-os/common';
import { ConversationPanel, ThreadForksMenu } from './conversation-panel';
import type {
  CurrentUser,
  ThreadSummary,
  ConversationMatch,
} from '@overture-os/contracts';
import { Chat } from './chat';
import { Archive } from './archive';
import { ChatSidebar, useThreadTitle } from './chat-sidebar';
import { SelectedMessageDialog } from './selected-message-dialog';
import { useHistoryActions } from './history-actions';
import { isMessageMatch, useConversationFind, type ChatTarget } from './search';

const ARCHIVE = 'archive';
const NOTIFICATIONS = 'notifications';
type Tab = {
  key: string;
  target: ChatTarget;
} & (
  | { kind: 'chat'; thread: ThreadSummary | null; panel: PanelStore }
  | { kind: 'archive' | 'notifications' | 'deleted'; thread: null }
);
const logger = createLogger({ sinks: [consoleSink()], minLevel: 'warn' });
const newTab = (thread: ThreadSummary | null): Tab => ({
  key: crypto.randomUUID(),
  kind: 'chat',
  panel: createPanelStore({ logger }),
  thread,
  target: null,
});

type WorkspaceProps = { user: CurrentUser; connected: boolean };

export function Workspace(props: WorkspaceProps) {
  const t = useTranslations('announce');
  const [count, announce] = useState<number>();
  return (
    <SidebarProvider className="text-ui">
      <ModelSearchAnnouncer value={announce}>
        <WorkspaceTabs {...props} />
        <div role="status" className="sr-only">
          {count !== undefined &&
            (count > 0 ? t('modelsFound', { count }) : t('modelsNotFound'))}
        </div>
      </ModelSearchAnnouncer>
    </SidebarProvider>
  );
}

function WorkspaceTabs({ user, connected }: WorkspaceProps) {
  const t = useTranslations('shell');
  const common = useTranslations('common');
  const notificationText = useTranslations('notificationCentre');
  const threadTitle = useThreadTitle();
  const models = useModels(connected);
  const [search] = useState(() => createSearchStore({ api: window.desktop }));
  useEffect(() => search.clear, [search]);
  const [archiveRevision, setArchiveRevision] = useState(0);
  const [selectionDraft, setSelectionDraft] = useState('');
  const [openFailed, setOpenFailed] = useState(false);
  const pending = useRef<{ threadId: string } | null>(null);
  const [tabs, setTabs] = useState(() => [newTab(null)]);
  const [active, setActive] = useState(tabs[0].key);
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
  const [toasterId] = useState(() => crypto.randomUUID());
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
  const [closedPanel] = useState(() => createPanelStore({ logger }));
  const panel = selected?.kind === 'chat' ? selected.panel : closedPanel;
  const panelThread =
    selected?.thread && (listed.get(selected.thread.id) ?? selected.thread);
  const panelThreadId = selected?.thread?.id ?? null;
  useLayoutEffect(() => {
    if (isChat) panel.showThread(panelThreadId, active);
  }, [panel, panelThreadId, active, isChat]);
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
    const tab = thread && tabs.find((item) => item.thread?.id === thread.id);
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
      isMessageMatch(match) ? { seq: match.seq } : null,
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
    pending.current = null;
    const others = tabs.filter((tab) => tab.key !== key);
    if (others.length === 0) others.push(newTab(null));
    setTabs(others);
    if (active === key)
      setActive(
        others[
          Math.min(
            tabs.findIndex((tab) => tab.key === key),
            others.length - 1,
          )
        ].key,
      );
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

  return (
    <>
      <Activity mode={connected ? 'visible' : 'hidden'}>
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
                    <TooltipContent side="bottom">
                      {sidebarLabel}
                    </TooltipContent>
                  </Tooltip>
                }
                profile={
                  <RailUserMenu
                    user={user}
                    triggerClassName={RAIL_BUTTON}
                    onSignOut={() => {
                      setSignOutFailed(false);
                      void window.desktop
                        .signOut()
                        .catch(() => setSignOutFailed(true));
                    }}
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
              selectedId={selected?.thread?.id}
              failed={failed}
              reload={reload}
              open={open}
            />
            {openMobile && signOutError}
          </Sidebar>
        </HistorySelectionProvider>
      </Activity>
      <WorkspaceLayout
        workspaceAllowed={isChat && connected}
        panel={panel}
        renderPanel={(hide) => (
          <ConversationPanel
            panel={panel}
            thread={panelThread ?? null}
            hide={hide}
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
                  onClick={() => open(null)}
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
                      models={models}
                      user={user}
                      fork={actions.fork}
                      openThread={openById}
                      deleted={deleted}
                      target={
                        tab.key === active && find.target !== undefined
                          ? find.target
                          : tab.target
                      }
                      tabKey={tab.key}
                      thread={tab.thread}
                      history={history}
                      update={update}
                      reloadHistory={reload}
                      setArchived={setArchived}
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
    </>
  );
}
