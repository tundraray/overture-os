'use client';

import type { ReactElement, ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useAuiState } from '@assistant-ui/react';
import {
  GitBranchIcon,
  MenuIcon,
  PanelRightIcon,
  SearchIcon,
  SquarePenIcon,
  WorkflowIcon,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { AgentHeader } from '@/features/agents/agent-header';
import { ShimmerLabel } from '@/components/surfaces';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useSidebar } from '@/components/ui/sidebar';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useShortcutLabel } from '@/features/shell/use-global-shortcuts';
import type { ThreadForksResponse } from '@overture-os/contracts';
import { useResource, type Resource } from '@/hooks/use-resource';
import { useFeedStoreSelector } from '@/features/chat/feed/feed-context';
import {
  isPageRoute,
  parseShellRoute,
  recordPath,
  threadPath,
  trackerTaskPath,
  type ShellRoute,
} from '@/lib/shell-route';
import { selectMainItem } from '@/lib/shell/main-thread';
import { useShellServices } from '@/lib/shell/shell-services';
import { cn } from '@/lib/utils';
import { MENU_BUTTON_ATTRIBUTE } from './app-sidebar';
import { TRACKER_ICON } from '@/features/tracker/task-card';
import {
  useConversationFeed,
  useMainViewState,
} from '@/lib/shell/main-view-state';
import { PageHeaderSlot } from '@/components/page-header';
import { ShellLink } from '@/components/shell-link';
import { useShellActions } from '@/lib/shell/shell-actions';
import { useShellStatus } from '@/lib/shell/shell-services';
import { HeaderBell } from './notification-bell';
import { NewsDot, useHasNews } from './whats-new';
import type { TourStepName } from '@/lib/shell/tour-step';
import { RunButton } from './workspace/workspace-panel';
import { WORKSPACE_ID } from '@/lib/shell/panel-store';

/**
 * HD-03 content: `hidden` on `/`, `loading` until the open thread's metadata is known, `empty` on TH-06 / TH-07
 * (no title, no skeleton), `text` otherwise.
 */
export type HeaderTitle =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'text'; text: string; pending: boolean };

export type ChatHeaderViewProps = {
  title: HeaderTitle;
  workspaceOpen: boolean;
  onToggleWorkspace: () => void;
  onNewChat: () => void;
  /** Content of the HD-03 slot in place of the title, with its own `h1` (the agent page's AV-01). */
  heading?: ReactNode;
  /** HD-04, the panel button (feed-widgets MC-1): the panel from 1024 px, the drawer below it; agent routes have none. */
  showWorkspaceToggle?: boolean;
  /** The open conversation's actions before the panel button: a test run's "Open agent" and "Progress and outcome" (KD-6). */
  action?: ReactNode;
  /** «Find in conversation» before the panel button (chat-elements EL-10); none without an open conversation. */
  onFind?: () => void;
  /** The notification bell before «New chat», below 768 px only (attention-push AP-08). */
  bell?: ReactNode;
  /** An unseen "What's new" entry: the dot on "Menu", where the rail hides below 768 px (D-21). */
  hasNews?: boolean;
};

/** HD-01 icon buttons: 28 px with a 16 px icon, 36 / 20 px under a finger; HD-04 pressed comes with `ghost`. */
const ICON_BUTTON =
  'text-subtle-foreground hover:text-muted-foreground touch:[&_svg]:size-5';

// Below 640 px the actions are icon buttons, so the title keeps the room (create-and-test, 360 px).
const ACTION = buttonVariants({
  variant: 'outline',
  size: 'sm',
  className: 'shrink-0 max-sm:size-8 max-sm:px-0 max-sm:touch:size-10',
});
const ACTION_TEXT = 'max-sm:sr-only';
const ACTION_ICON = 'sm:hidden';

/** HD-01: presentational header; the sidebar state comes from `SidebarProvider`, the rest from props. */
export function ChatHeaderView({
  title,
  workspaceOpen,
  onToggleWorkspace,
  onNewChat,
  heading,
  showWorkspaceToggle = true,
  action,
  onFind,
  bell,
  hasNews = false,
}: ChatHeaderViewProps) {
  const t = useTranslations('shell');
  const { toggleSidebar } = useSidebar();
  const menuButtonProps = { [MENU_BUTTON_ATTRIBUTE]: '' };
  const sidebarShortcut = useShortcutLabel('toggle-sidebar');
  const newChatShortcut = useShortcutLabel('new-chat');
  const findShortcut = useShortcutLabel('find-in-conversation');

  return (
    <header
      // From 768 px the header lies on the frame in the chrome row, without a background or a border, and the page
      // container's fade marks the scroll; below it the page scrolls under the header's scrim and seam line (HD-01).
      // The sidebar toggle is in the rail. A panel screen's actions take a second line below 768 px.
      className="flex min-h-(--chrome-height) shrink-0 flex-wrap items-center gap-x-1 px-2 max-md:border-b max-md:border-border-seam max-md:bg-surface-scrim md:flex-nowrap md:px-4"
    >
      <WithTooltip
        label={t('header.menuTooltip', { shortcut: sidebarShortcut })}
      >
        <Button
          {...menuButtonProps}
          variant="ghost"
          size="icon-sm"
          className={cn(ICON_BUTTON, 'md:hidden')}
          aria-label={t(hasNews ? 'header.menuWithNews' : 'header.menu')}
          aria-haspopup="dialog"
          // Below 768 px the rail is in the shelf behind "Menu": the tour's "Agents" step stands at it (D-23).
          data-tour={'agents' satisfies TourStepName}
          onClick={toggleSidebar}
        >
          {/* The touch button is larger than its icon: the dot keeps to the icon, as on a rail button. */}
          <span className="relative flex p-1">
            <MenuIcon aria-hidden />
            {hasNews && <NewsDot />}
          </span>
        </Button>
      </WithTooltip>
      {heading ?? <PageTitle title={title} />}
      {action}
      {onFind !== undefined && (
        <WithTooltip label={t('find.openTooltip', { shortcut: findShortcut })}>
          <Button
            variant="ghost"
            size="icon-sm"
            className={ICON_BUTTON}
            aria-label={t('find.open')}
            aria-keyshortcuts="Control+F Meta+F"
            onClick={onFind}
          >
            <SearchIcon aria-hidden />
          </Button>
        </WithTooltip>
      )}
      {showWorkspaceToggle && (
        <Button
          variant="ghost"
          size="icon-sm"
          className={ICON_BUTTON}
          aria-label={t(workspaceOpen ? 'panel.hide' : 'panel.open')}
          aria-expanded={workspaceOpen}
          aria-controls={workspaceOpen ? WORKSPACE_ID : undefined}
          data-shell-focus="workspace-toggle"
          data-tour={'panel' satisfies TourStepName}
          onClick={onToggleWorkspace}
        >
          <PanelRightIcon aria-hidden />
        </Button>
      )}
      {bell}
      <WithTooltip
        label={t('sidebar.newChatTooltip', { shortcut: newChatShortcut })}
      >
        <Button
          variant="ghost"
          size="icon-sm"
          // From 768 px it shows only while the sidebar is collapsed, before the title (HD-05): the rail has no "New chat".
          className={cn(
            ICON_BUTTON,
            'md:-order-1 md:hidden md:group-has-[[data-slot=sidebar][data-state=collapsed]]/sidebar-wrapper:inline-flex',
          )}
          aria-label={t('sidebar.newChat')}
          aria-keyshortcuts="Control+Shift+O Meta+Shift+O"
          data-tour={'new-chat' satisfies TourStepName}
          onClick={onNewChat}
        >
          <SquarePenIcon aria-hidden />
        </Button>
      </WithTooltip>
    </header>
  );
}

/** Header icon button with its name and shortcut in a tooltip below it; `narrowOnly` while it is an icon (below 640 px). */
function WithTooltip({
  label,
  narrowOnly = false,
  children,
}: {
  label: string;
  narrowOnly?: boolean;
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent
        side="bottom"
        className={narrowOnly ? 'sm:hidden' : undefined}
      >
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

/** HD-03: the page's level-one heading; focused programmatically after navigation with a coarse pointer. */
function PageTitle({ title }: { title: HeaderTitle }) {
  const t = useTranslations('shell.sidebar');
  return (
    <h1
      tabIndex={-1}
      data-shell-focus="page-title"
      aria-busy={title.kind === 'loading' ? true : undefined}
      className="min-w-0 flex-1 truncate px-1 text-ui font-medium outline-none"
    >
      {title.kind === 'hidden' && (
        <span className="sr-only">{t('newChat')}</span>
      )}
      {title.kind === 'loading' && (
        <Skeleton aria-hidden className="h-4 w-40" />
      )}
      {title.kind === 'text' && (
        <ShimmerLabel active={title.pending} title={title.text}>
          {title.text}
        </ShimmerLabel>
      )}
    </h1>
  );
}

type ChatHeaderProps = {
  workspaceOpen: boolean;
  onToggleWorkspace: () => void;
};

/**
 * HD-01 container: derives the title from the route and the runtime, and wires the shell actions.
 * `/agents` → "Agents" (MC-4); `/account` → "My access" (MC-7); `/notifications` → "Notifications" (attention-push MC-12); an agent page → `AgentHeader` (AV-01),
 * which needs `AgentFeedProvider` above; a panel or library address → the slot its screen fills through
 * `PageHeader` (AD-01, LB-01); none of them has the panel button.
 */
export function ChatHeader({
  workspaceOpen,
  onToggleWorkspace,
}: ChatHeaderProps) {
  const { newChat, findInConversation } = useShellActions();
  const { mainRemoteId } = useMainViewState();
  const hasNews = useHasNews();
  const t = useTranslations('shell.page');
  const tChat = useTranslations('chat');
  const tSchema = useTranslations('shell.schema');
  const tCentre = useTranslations('notificationCentre');
  const route = parseShellRoute(usePathname());
  const title = useHeaderTitle();
  const routeTitle = ROUTE_TITLES[route.kind];
  const training = useFeedStoreSelector(
    useConversationFeed(),
    (state) => state.view?.training ?? null,
    null,
  );
  // "Progress and outcome" in place of the panel button (KD-6): in a training's own conversation, whose view needs its
  // agent, and in a chat whose test run has its first round (UXRD CT-03).
  const run =
    route.kind === 'chat' &&
    training !== null &&
    (training.testRun
      ? (training.run?.rounds.length ?? 0) > 0
      : training.isRoot && training.agentId !== null)
      ? training
      : null;

  return (
    <ChatHeaderView
      title={
        route.kind === 'notifications'
          ? { kind: 'text', text: tCentre('title'), pending: false }
          : routeTitle === undefined
            ? title
            : { kind: 'text', text: t(routeTitle), pending: false }
      }
      bell={<HeaderBell current={route.kind === 'notifications'} />}
      hasNews={hasNews}
      heading={routeHeading(route)}
      action={
        route.kind === 'chat' && (
          <>
            <TrackerTaskCaption />
            <ForksButton />
            {run?.testRun === true && run.agentId !== null && (
              <WithTooltip label={tChat('testRun.openAgent')} narrowOnly>
                <ShellLink href={recordPath(run.agentId)} className={ACTION}>
                  <WorkflowIcon aria-hidden className={ACTION_ICON} />
                  <span className={ACTION_TEXT}>
                    {tChat('testRun.openAgent')}
                  </span>
                </ShellLink>
              </WithTooltip>
            )}
            {run !== null && (
              <WithTooltip label={tSchema('runTitle')} narrowOnly>
                <RunButton className={ACTION}>
                  <PanelRightIcon aria-hidden className={ACTION_ICON} />
                  <span className={ACTION_TEXT}>{tSchema('runTitle')}</span>
                </RunButton>
              </WithTooltip>
            )}
          </>
        )
      }
      onFind={
        route.kind === 'chat' && mainRemoteId !== undefined
          ? () => {
              findInConversation();
            }
          : undefined
      }
      showWorkspaceToggle={route.kind === 'chat' && run === null}
      workspaceOpen={workspaceOpen}
      onToggleWorkspace={onToggleWorkspace}
      onNewChat={newChat}
    />
  );
}

/**
 * TT-10: "For the task “{title}”", the link to the conversation's tracker task, first in the actions row. The view
 * names the task — with its current title — only while the conversation is linked to it: a fork, an unlinked
 * conversation and one whose task was deleted read `null` (KD-5). Below 640 px the icon alone, the text its name
 * and hint; the title is cut after 200 px, from 1024 px after 320 px, the whole one in the hint.
 */
function TrackerTaskCaption() {
  const t = useTranslations('tracker');
  const task = useFeedStoreSelector(
    useConversationFeed(),
    (state) => (state.view?.kind === 'thread' ? state.view.trackerTask : null),
    null,
  );
  if (task === null) return null;
  const caption = t('caption', { title: task.title });
  return (
    <WithTooltip label={caption}>
      <ShellLink
        href={trackerTaskPath(task.id)}
        aria-label={caption}
        className={buttonVariants({
          variant: 'ghost',
          size: 'sm',
          className:
            'min-w-0 shrink max-sm:size-8 max-sm:px-0 max-sm:touch:size-10',
        })}
      >
        <TRACKER_ICON aria-hidden />
        <span aria-hidden className="truncate max-sm:hidden">
          {t.rich('captionText', {
            title: task.title,
            name: (chunks) => (
              <span className="inline-block max-w-50 truncate align-bottom lg:max-w-80">
                {chunks}
              </span>
            ),
          })}
        </span>
      </ShellLink>
    </WithTooltip>
  );
}

const MENU_LINE = 'text-muted-foreground px-1.5 py-1 text-caption';

/** FK-04: the source conversation's forks, while it has one (KD-10); the menu reads the list at every open. */
function ForksButton() {
  const t = useTranslations('shell.forks');
  const thread = useFeedStoreSelector(
    useConversationFeed(),
    (state) => (state.view?.kind === 'thread' ? state.view.thread : null),
    null,
  );
  if (thread === null || thread.forkCount === 0) return null;
  const count = thread.forkCount;
  return (
    <DropdownMenu>
      <WithTooltip label={t('tooltip', { count })}>
        <DropdownMenuTrigger
          className={buttonVariants({
            variant: 'ghost',
            size: 'sm',
            className: 'shrink-0 tabular-nums',
          })}
          aria-label={t('label', { count })}
        >
          <GitBranchIcon aria-hidden />
          {count}
        </DropdownMenuTrigger>
      </WithTooltip>
      <DropdownMenuContent align="end" className="w-auto min-w-56">
        <ForksList threadId={thread.id} forkCount={count} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The conversation's forks, newest first, read on mount: the header's menu «Forks» and the Overview's «Branches». The
 * key holds `forkCount`, so a new fork reads the list again; mount it only while there are forks.
 */
export function useThreadForks(
  threadId: string,
  forkCount: number,
): Resource<ThreadForksResponse> {
  const { apiClient } = useShellServices();
  return useResource(
    () => apiClient.getThreadForks(threadId),
    `${threadId}:${forkCount}`,
    'web-shell forks',
  );
}

/** The forks menu's items, newest first; mounted with the open menu, so each open reads the list again. */
function ForksList({
  threadId,
  forkCount,
}: {
  threadId: string;
  forkCount: number;
}) {
  const t = useTranslations('shell.forks');
  const tThread = useTranslations('shell.thread');
  const format = useFormatter();
  const forks = useThreadForks(threadId, forkCount);
  if (forks.status === 'loading')
    return <p className={MENU_LINE}>{t('loading')}</p>;
  if (forks.status === 'error')
    return (
      <>
        <p className={MENU_LINE}>{t('loadFailed')}</p>
        <DropdownMenuItem closeOnClick={false} onClick={forks.reload}>
          {t('retry')}
        </DropdownMenuItem>
      </>
    );
  return forks.data?.threads.map((fork) => (
    <DropdownMenuItem
      key={fork.id}
      render={<ShellLink href={threadPath(fork.id)} />}
      className="flex-col items-start gap-0"
    >
      <span>{fork.title ?? tThread('untitled')}</span>
      <span className="text-muted-foreground text-caption">
        {format.dateTime(new Date(fork.createdAt), 'dayTime')}
      </span>
    </DropdownMenuItem>
  ));
}

function routeHeading(route: ShellRoute): ReactNode {
  if (route.kind === 'agent') return <AgentHeader />;
  if (isPageRoute(route)) return <PageHeaderSlot />;
  return undefined;
}

/** Fixed page headings: "Agents" (agent-platform MC-4), "My access" (enterprise-access MC-7), "Archive" (HO-07). */
const ROUTE_TITLES: Partial<
  Record<ShellRoute['kind'], 'agents' | 'account' | 'archive'>
> = {
  agents: 'agents',
  account: 'account',
  archive: 'archive',
};

/**
 * `/` → hidden. `/chat/<id>` → empty on TH-06 / TH-07; loading while the main view is switching or until
 * the open thread's list metadata is known (a direct link resolves before its item exists); then its title
 * or the pending placeholder.
 */
function useHeaderTitle(): HeaderTitle {
  const t = useTranslations('shell.thread');
  const { view, routeThreadId } = useMainViewState();
  const mainItem = useAuiState(selectMainItem);
  const remoteId = mainItem?.remoteId;
  const titleWaiting = useShellStatus(
    (s) => remoteId !== undefined && s.titleWaiting[remoteId] === true,
  );

  if (routeThreadId === undefined) return { kind: 'hidden' };
  if (view.kind === 'not-found' || view.kind === 'load-error')
    return { kind: 'empty' };
  if (
    view.kind === 'switching' ||
    mainItem === undefined ||
    remoteId !== routeThreadId
  )
    return { kind: 'loading' };
  const text = mainItem.title?.trim() ?? '';
  if (text !== '') return { kind: 'text', text, pending: false };
  return { kind: 'text', text: t('untitled'), pending: titleWaiting };
}
