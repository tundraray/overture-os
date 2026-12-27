'use client';

import {
  USER_MENU_ATTRIBUTE,
  useSidebar,
  Button,
  ChatSidebar,
  Sidebar,
  SidebarContent,
  SidebarMenuAction,
  ArchiveNavigation,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@overture-os/ui';
import type { TourStepName } from '@/lib/shell/tour-step';
import { useRef, type MouseEvent } from 'react';
import { usePathname } from 'next/navigation';
import { FileUpIcon, XIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';

import { useAdminRight } from '@/lib/shell/use-admin-right';
import { AdminSidebarNav } from '@/features/admin/admin-sidebar-nav';
import { useShortcutLabel } from '@/features/shell/use-global-shortcuts';
import { useMediaQuery } from '@/features/shell/use-media-query';
import { archivePath, parseShellRoute } from '@/lib/shell-route';
import { focusShellTarget } from '@/lib/focus';
import { ShellLink } from '@/components/shell-link';
import { ConversationSearch } from '@/features/search/conversation-search';
import { offerShown } from '@/lib/shell/notifications-store';
import { useEnableNotifications } from '@/lib/shell/use-enable-notifications';
import { useShellActions } from '@/lib/shell/shell-actions';
import { useShellServices } from '@/lib/shell/shell-services';
import { THREAD_LINK_ATTRIBUTE } from '@/components/thread-menu';
import { ThreadHistoryList } from './history/thread-history-list';
import { NavRail, SIDEBAR_ID } from './nav-rail';

/**
 * Marks the header button that opens the mobile drawer; focus returns to it when the drawer is dismissed
 * (Esc, «Close menu», a tap or a swipe on the page).
 */
export const MENU_BUTTON_ATTRIBUTE = 'data-shell-menu-button';

const focusMenuButton = (): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[${MENU_BUTTON_ATTRIBUTE}]`);

/**
 * SB-01: the rail RL-01 and the sidebar card at ≥ 768 px (collapsed, the rail alone), the modal shelf SB-13 below.
 * The thread list mounts inside `nav "Chat history"`. On a panel address the panel's sections take the place of
 * "New chat" and the list, unless the user has no right there (AD-02 keeps the ordinary sidebar). The search
 * field SR-01 stands above the list; while it holds a searchable text the matches take the list's place, and the
 * list stays mounted, hidden, with its pages and scroll.
 */
export function AppSidebar() {
  const t = useTranslations('shell.sidebar');
  const tCommon = useTranslations('common');
  const tImport = useTranslations('shell.import');
  const { newChat, importFromFile } = useShellActions();
  const { isMobile, setOpenMobile } = useSidebar();
  const route = parseShellRoute(usePathname());
  const adminRight = useAdminRight();
  const panel = route.kind === 'admin' && adminRight !== 'denied';
  const newChatRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLAnchorElement>(null);
  // Set when the drawer closes because a thread or SB-03 was picked: that action focuses its own target
  // (HD-03 or the composer, UXRD 7.4), so the drawer must not pull focus back to "Menu" after its exit transition.
  const actionOwnsFocus = useRef(false);
  const newChatShortcut = useShortcutLabel('new-chat');
  // SB-03 shows its shortcut inline only where a keyboard is likely: ≥ 1024 px with a fine pointer.
  const showShortcutHint =
    useMediaQuery('(min-width: 1024px) and (pointer: fine)') && !isMobile;

  const finalFocus = (): HTMLElement | false | null => {
    if (!actionOwnsFocus.current) return focusMenuButton();
    actionOwnsFocus.current = false;
    return false;
  };

  // A pick that focuses its own target (a section's h1) closes the drawer.
  const onMobilePick = (): void => {
    actionOwnsFocus.current = true;
    setOpenMobile(false);
  };

  const onHistoryClick = (event: MouseEvent<HTMLElement>): void => {
    if (
      isMobile &&
      event.target instanceof Element &&
      event.target.closest(`[${THREAD_LINK_ATTRIBUTE}]`) !== null
    ) {
      actionOwnsFocus.current = true;
    }
  };

  return (
    <Sidebar
      id={SIDEBAR_ID}
      labels={{
        history: tCommon('chatHistory'),
        close: tCommon('closeMenu'),
        resize: tCommon('resizeSidebar'),
      }}
      rail={<NavRail onMobilePick={onMobilePick} />}
      initialFocus={panel ? backRef : newChatRef}
      finalFocus={finalFocus}
    >
      {panel ? (
        <SidebarContent>
          <nav aria-label={t('panel')} className="p-2">
            <AdminSidebarNav
              loading={adminRight === 'unknown'}
              backRef={backRef}
              onMobilePick={onMobilePick}
            />
          </nav>
        </SidebarContent>
      ) : (
        <ChatSidebar
          aria-label={tCommon('chatHistory')}
          onClick={onHistoryClick}
          newChat={{
            ref: newChatRef,
            'data-tour': 'new-chat' satisfies TourStepName,
            'aria-keyshortcuts': 'Control+Shift+O Meta+Shift+O',
            onClick: () => {
              if (isMobile) onMobilePick();
              newChat();
            },
            children: t('newChat'),
          }}
          shortcut={
            showShortcutHint ? newChatShortcut.replaceAll('+', ' ') : undefined
          }
          action={
            <Tooltip>
              <TooltipTrigger
                render={
                  <SidebarMenuAction
                    aria-label={tImport('action')}
                    onClick={() => {
                      if (isMobile) onMobilePick();
                      importFromFile();
                    }}
                  />
                }
              >
                <FileUpIcon aria-hidden />
              </TooltipTrigger>
              <TooltipContent>{tImport('action')}</TooltipContent>
            </Tooltip>
          }
          navigation={
            <ArchiveNavigation
              isActive={route.kind === 'archive'}
              render={
                <ShellLink
                  href={archivePath()}
                  onClick={() => {
                    if (!isMobile) return;
                    onMobilePick();
                    focusShellTarget('page-title');
                  }}
                />
              }
            />
          }
        >
          <ConversationSearch>
            <ThreadHistoryList />
          </ConversationSearch>
        </ChatSidebar>
      )}
      <NotificationOffer />
    </Sidebar>
  );
}

const focusUserMenu = (): void =>
  document.querySelector<HTMLElement>(`[${USER_MENU_ATTRIBUTE}]`)?.focus();

/**
 * LF-03 of the live-feed UXRD: the offer at the bottom of the sidebar card and of the drawer. "Turn on notifications"
 * asks the browser, «×» hides the offer in this browser; after the browser's answer the offer is gone and focus moves
 * to the avatar in the rail (SB-11). Its appearance is not announced: it is not urgent and stands in the sidebar's
 * Tab order.
 */
function NotificationOffer() {
  const t = useTranslations('shell.notifications');
  const { notifications, currentUser } = useShellServices();
  const level = useStore(currentUser, (state) => state.user?.notificationLevel);
  const shown = useStore(notifications, (state) => offerShown(state, level));
  const askBrowser = useEnableNotifications();

  if (!shown) return null;

  async function enable(): Promise<void> {
    await askBrowser();
    focusUserMenu();
  }

  return (
    <div className="relative mx-2 mb-2 flex flex-col items-start gap-2 rounded-md border border-border bg-sidebar p-3 pr-9">
      <p className="text-caption">{t('offer')}</p>
      <Button variant="outline" size="sm" onClick={() => void enable()}>
        {t('enable')}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute top-2 right-2 touch:top-0 touch:right-0"
        aria-label={t('dismiss')}
        onClick={() => {
          notifications.dismissOffer();
          focusUserMenu();
        }}
      >
        <XIcon aria-hidden />
      </Button>
    </div>
  );
}
