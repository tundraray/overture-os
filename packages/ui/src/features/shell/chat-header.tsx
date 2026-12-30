'use client';

import { threadPath, trackerTaskPath } from '@overture-os/contracts';
import type { ReactElement, ReactNode } from 'react';
import { useAuiState } from '@assistant-ui/react';
import {
  MenuIcon,
  PanelRightIcon,
  PlusIcon,
  SquarePenIcon,
  WorkflowIcon,
} from 'lucide-react';
import { useTranslations } from 'use-intl';

import type { ThreadForksResponse } from '@overture-os/contracts';
import {
  WORKSPACE_ID,
  cliOf,
  isChatRoute,
  isPageRoute,
  parseShellRoute,
  projectPath,
  recordPath,
  type ShellRoute,
} from '@overture-os/client';
import { useSidebar, ShellHeader } from '../../sidebar';
import { Button, buttonVariants } from '../../button';
import { ConversationFindButton } from '../../conversation-find';
import { CliName } from '../../cli-name';
import { cn } from '../../utils';
import {
  ForksMenu,
  useConversationForks,
  ForksMenuItems,
} from '../../conversation-forks';
import { Skeleton } from '../../skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../tooltip';
import { TooltipIconButton } from '../../tooltip-icon-button';
import { ShimmerLabel } from '../../documents/form-parts';
import { useAppPath } from '../../app-platform';
import { WINDOW_TABS_ATTRIBUTE } from '../../focus';
import type { Resource } from '../../use-resource';
import { useFeedStoreSelector } from '../chat/feed/feed-context';
import {
  useShellServices,
  useShellStatus,
} from '../../lib/shell/shell-services';
import { ShellLink } from '../../shell-link';
import { useShellActions } from '../../lib/shell/shell-actions';
import { selectMainItem } from '../../lib/shell/main-thread';
import {
  useConversationFeed,
  useMainViewState,
  type PlaceView,
} from '../../lib/shell/main-view-state';
import type { TourStepName } from '../../lib/shell/tour-step';
import { useShortcutLabel } from './use-global-shortcuts';
import { useReadErrors } from '../../read-errors';
import { MENU_BUTTON_ATTRIBUTE } from './app-sidebar';
import { TRACKER_ICON } from '../../tracker-icon';
import { PROJECT_ICON } from '../../project-icon';
import { useConversationProject } from '../projects/use-conversation-project';
import { useConversationName } from '../../lib/shell/use-assistant';
import { useProjectName } from '../../lib/shell/use-project-name';
import { PageHeaderSlot } from '../../page-header';
import { NotificationBell } from './notification-bell';
import { NewsDot, useHasNews } from './whats-new';
import { RunButton } from './workspace/workspace-panel';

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
  /** Who answers in the conversation, before its title: a CLI; an agent on a model is not named. */
  agent?: ReactNode;
  workspaceOpen: boolean;
  onToggleWorkspace: () => void;
  onNewChat: () => void;
  /** Content of the HD-03 slot in place of the title, with its own `h1`; a row of its own under `tabs`. */
  heading?: ReactNode;
  /** With `tabs` the heading's title stands on the tab: it is hidden here, and its actions stay in the row of tabs. */
  titleOnTab?: boolean;
  /** The app's row of open screens: it takes the title's place, and «+» closes the header at any width. */
  tabs?: ReactNode;
  /** HD-04, the panel button (feed-widgets MC-1): the panel from 1024 px, the drawer below it; only a conversation has it. */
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
  agent,
  workspaceOpen,
  onToggleWorkspace,
  onNewChat,
  heading,
  titleOnTab = false,
  tabs,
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

  const windowTabsProps = { [WINDOW_TABS_ATTRIBUTE]: '' };
  const twoRows = tabs !== undefined && heading !== undefined && !titleOnTab;

  const chrome = (
    <ShellHeader
      className={cn(
        tabs !== undefined && 'flex-nowrap',
        // The seam lies under the whole header.
        twoRows && 'max-md:border-b-0',
      )}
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
          onClick={toggleSidebar}
        >
          {/* The touch button is larger than its icon: the dot keeps to the icon, as on a rail button. */}
          <span className="relative flex p-1">
            <MenuIcon aria-hidden />
            {hasNews && <NewsDot />}
          </span>
        </Button>
      </WithTooltip>
      {tabs === undefined ? (
        <>
          {agent}
          {heading ?? <PageTitle title={title} />}
        </>
      ) : (
        <>
          <div {...windowTabsProps} className="contents">
            {tabs}
          </div>
          {agent}
          {heading === undefined && (
            <PageTitle title={title} className="sr-only" />
          )}
          {titleOnTab && (
            <div data-title-on-tab className="contents">
              {heading}
            </div>
          )}
        </>
      )}
      {action}
      {onFind !== undefined && (
        <ConversationFindButton shortcut={findShortcut} onClick={onFind} />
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
      {tabs === undefined ? (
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
      ) : (
        <TooltipIconButton
          tooltip={t('sidebar.newChatTooltip', { shortcut: newChatShortcut })}
          aria-label={t('tabs.newChat')}
          aria-keyshortcuts="Control+Shift+O Meta+Shift+O"
          className="size-7 touch:size-9"
          data-tour={'new-chat' satisfies TourStepName}
          onClick={onNewChat}
        >
          <PlusIcon aria-hidden />
        </TooltipIconButton>
      )}
    </ShellHeader>
  );
  if (!twoRows) return chrome;
  return (
    <>
      {chrome}
      <ShellHeader>{heading}</ShellHeader>
    </>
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
function PageTitle({
  title,
  className,
}: {
  title: HeaderTitle;
  className?: string | undefined;
}) {
  const t = useTranslations('shell.sidebar');
  return (
    <h1
      tabIndex={-1}
      data-shell-focus="page-title"
      aria-busy={title.kind === 'loading' ? true : undefined}
      className={cn(
        'min-w-0 flex-1 truncate px-1 text-ui font-medium outline-none',
        className,
      )}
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

type ChatHeaderProps = Pick<ChatHeaderViewProps, 'tabs'> & {
  placeView: PlaceView;
  workspaceOpen: boolean;
  onToggleWorkspace: () => void;
};

/**
 * HD-01 container: derives the title from the route and the runtime, and wires the shell actions.
 * `/account` → "My access" (MC-7), in a row of its own under the app's row of open screens; `/notifications` → "Notifications" (attention-push MC-12); a panel or library address → the slot its screen fills through
 * `PageHeader` (AD-01, LB-01); none of them has the panel button.
 */
export function ChatHeader({
  tabs,
  placeView,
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
  const route = parseShellRoute(useAppPath());
  const threadTitle = useHeaderTitle();
  const routeTitle = ROUTE_TITLES[route.kind];
  const title: HeaderTitle =
    route.kind === 'notifications'
      ? { kind: 'text', text: tCentre('title'), pending: false }
      : routeTitle === undefined
        ? threadTitle
        : { kind: 'text', text: t(routeTitle), pending: false };
  const training = useFeedStoreSelector(
    useConversationFeed(),
    (state) => state.view?.training ?? null,
    null,
  );
  const cli = useFeedStoreSelector(
    useConversationFeed(),
    (state) => cliOf(state.view)?.executor ?? state.startingCli,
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
      title={title}
      agent={
        route.kind === 'chat' &&
        placeView === 'shown' &&
        cli !== null && <CliName executor={cli} className="px-1 text-ui" />
      }
      bell={
        <NotificationBell
          variant="header"
          current={route.kind === 'notifications'}
        />
      }
      hasNews={hasNews}
      tabs={tabs}
      heading={
        isPageRoute(route) ? (
          <PageHeaderSlot />
        ) : tabs !== undefined && route.kind === 'account' ? (
          <PageTitle title={title} />
        ) : undefined
      }
      titleOnTab={route.kind === 'project'}
      action={
        route.kind === 'chat' &&
        placeView === 'shown' && (
          <>
            <ProjectButton />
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
        route.kind === 'chat' &&
        placeView === 'shown' &&
        mainRemoteId !== undefined
          ? () => {
              findInConversation();
            }
          : undefined
      }
      showWorkspaceToggle={
        isChatRoute(route) && placeView !== 'closed' && run === null
      }
      workspaceOpen={workspaceOpen}
      onToggleWorkspace={onToggleWorkspace}
      onNewChat={newChat}
    />
  );
}

/** What the conversation belongs to: a link with its name, below 640 px the icon alone. */
const ORIGIN_LINK = buttonVariants({
  variant: 'ghost',
  size: 'sm',
  className: 'min-w-0 shrink max-sm:size-8 max-sm:px-0 max-sm:touch:size-10',
});

/** The project of the open conversation. */
function ProjectButton() {
  const t = useTranslations('projects');
  const projectId = useConversationProject() ?? null;
  const name = useProjectName(projectId);
  if (projectId === null || name === null) return null;
  const label = t('ofChat', { name });
  return (
    <WithTooltip label={label}>
      <ShellLink
        href={projectPath(projectId)}
        aria-label={label}
        className={ORIGIN_LINK}
      >
        <PROJECT_ICON aria-hidden />
        <span
          aria-hidden
          className="min-w-0 max-w-50 truncate max-sm:hidden lg:max-w-80"
        >
          {name}
        </span>
      </ShellLink>
    </WithTooltip>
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
        className={ORIGIN_LINK}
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

/** FK-04: the source conversation's forks, while it has one (KD-10); the menu reads the list at every open. */
function ForksButton() {
  const thread = useFeedStoreSelector(
    useConversationFeed(),
    (state) => (state.view?.kind === 'thread' ? state.view.thread : null),
    null,
  );
  if (thread === null || thread.forkCount === 0) return null;
  return (
    <ForksMenu count={thread.forkCount}>
      <ForksList threadId={thread.id} forkCount={thread.forkCount} />
    </ForksMenu>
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
  const readErrors = useReadErrors();
  const { apiClient } = useShellServices();
  return useConversationForks(
    threadId,
    forkCount,
    apiClient.getThreadForks,
    readErrors,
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
  const forks = useThreadForks(threadId, forkCount);
  return (
    <ForksMenuItems
      forks={forks}
      link={(fork) => <ShellLink href={threadPath(fork.id)} />}
    />
  );
}

/** Fixed page headings: "My access" (enterprise-access MC-7), "Archive" (HO-07). */
const ROUTE_TITLES: Partial<Record<ShellRoute['kind'], 'account' | 'archive'>> =
  {
    account: 'account',
    archive: 'archive',
  };

/**
 * `/` → hidden. `/chat/<id>` → empty on TH-06 / TH-07; loading while the main view is switching or until
 * the open thread's list metadata is known (a direct link resolves before its item exists); then its name, the
 * assistant's included, or the pending placeholder.
 */
function useHeaderTitle(): HeaderTitle {
  const conversationName = useConversationName();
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
  const title = mainItem.title?.trim() ?? '';
  return {
    kind: 'text',
    text: conversationName({ id: remoteId, title }),
    pending: title === '' && titleWaiting,
  };
}
