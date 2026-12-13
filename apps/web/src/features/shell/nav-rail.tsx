'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import {
  BellIcon,
  BotIcon,
  ClockIcon,
  LibraryBigIcon,
  MessagesSquareIcon,
  PanelLeftIcon,
  PanelLeftOpenIcon,
  ShieldCheckIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { ShellLink } from '@/components/shell-link';
import { Button } from '@/components/ui/button';
import { useSidebar } from '@/components/ui/sidebar';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useShortcutLabel } from '@/features/shell/use-global-shortcuts';
import { focusShellTarget } from '@/lib/focus';
import {
  AGENTS_PATH,
  adminPath,
  appsPath,
  libraryPath,
  notificationsPath,
  parseShellRoute,
  schedulesPath,
  trackerPath,
} from '@/lib/shell-route';
import { useShellServices } from '@/lib/shell/shell-services';
import { useAdminRight } from '@/lib/shell/use-admin-right';
import type { TourStepName } from '@/lib/shell/tour-step';
import { useAttentionTotal, useBellName } from './notification-bell';
import { RailBadge } from './rail-badge';
import { UserMenu } from './user-menu';
import { WhatsNewButton } from './whats-new';
import { TRACKER_ICON } from '@/features/tracker/task-card';
import { RECORD_KIND_ICON } from '@/features/library/record-label';

/** `id` of SB-01, the card the rail's "Sidebar" button controls (rendered expanded and collapsed). */
export const SIDEBAR_ID = 'shell-sidebar';

/** Hover shows the name after 300 ms; focus shows it at once (design system, rail-button). */
const TOOLTIP_DELAY_MS = 300;

/** Rail button (design system, rail-button): 24 px, 36 px under a finger, the current section filled. */
const RAIL_BUTTON =
  'relative flex size-(--rail-button) shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground aria-[current=page]:bg-state-active aria-[current=page]:text-foreground data-popup-open:bg-state-active data-popup-open:text-foreground [&_svg]:size-4 touch:[&_svg]:size-5';

type NavRailProps = {
  /** A pick in the mobile drawer: the drawer closes and leaves the focus to the picked screen's `h1`. */
  onMobilePick: () => void;
};

/**
 * RL-01: the rail on the frame left of the sidebar card, and the left column of the drawer. On top, the chrome-row
 * cell with the sidebar toggle HD-02 (not in the drawer: there "Menu" in the header opens it); below, the sections
 * RL-02, the admin panel RL-03 while the user has the right (nothing, no room kept, while it is unknown), and at
 * the bottom the bell, "What's new" WN-01 and the avatar RL-04 that opens the user menu SB-11.
 */
export function NavRail({ onMobilePick }: NavRailProps) {
  const t = useTranslations('shell');
  const { isMobile } = useSidebar();
  const route = parseShellRoute(usePathname());
  const adminRight = useAdminRight();
  const awaiting = useStore(
    useShellServices().awaitingCount,
    (state) => state.count,
  );
  const tCentre = useTranslations('notificationCentre');
  const attention = useAttentionTotal();
  const bellName = useBellName(attention);

  // As a thread link (UXRD 7.4): a pick from the drawer focuses the page h1; a fine pointer leaves focus be.
  const onPick = isMobile
    ? (): void => {
        onMobilePick();
        focusShellTarget('page-title');
      }
    : undefined;

  return (
    <div
      data-slot="nav-rail"
      className="flex w-(--rail-width) shrink-0 flex-col items-center"
    >
      {!isMobile && <SidebarToggle />}
      <nav
        aria-label={t('rail.label')}
        className="flex min-h-0 w-full flex-1 flex-col items-center"
      >
        <div className="flex flex-col items-center gap-1.5 pt-2.5">
          <RailLink
            href="/"
            label={t('sidebar.chats')}
            icon={MessagesSquareIcon}
            current={route.kind === 'chat' || route.kind === 'archive'}
            onPick={onPick}
          />
          <RailLink
            href={trackerPath()}
            label={t('sidebar.tasks')}
            icon={TRACKER_ICON}
            current={route.kind === 'tracker' || route.kind === 'trackerTask'}
            onPick={onPick}
          />
          <RailLink
            href={AGENTS_PATH}
            label={t('sidebar.agents')}
            name={
              awaiting > 0
                ? t('sidebar.awaiting', {
                    section: t('sidebar.agents'),
                    count: awaiting,
                  })
                : undefined
            }
            icon={BotIcon}
            current={route.kind === 'agents' || route.kind === 'agent'}
            onPick={onPick}
            tour="agents"
          >
            {awaiting > 0 && <RailBadge count={awaiting} tone="approval" />}
          </RailLink>
          <RailLink
            href={libraryPath()}
            label={t('sidebar.library')}
            icon={LibraryBigIcon}
            current={route.kind === 'library'}
            onPick={onPick}
          />
          <RailLink
            href={appsPath()}
            label={t('sidebar.apps')}
            icon={RECORD_KIND_ICON.app}
            current={route.kind === 'apps' || route.kind === 'app'}
            onPick={onPick}
          />
          <RailLink
            href={schedulesPath()}
            label={t('sidebar.schedules')}
            icon={ClockIcon}
            current={route.kind === 'schedules' || route.kind === 'schedule'}
            onPick={onPick}
          />
        </div>
        {adminRight === 'admin' && (
          <div className="mt-2 flex">
            <RailLink
              href={adminPath('users')}
              label={t('rail.adminPanel')}
              icon={ShieldCheckIcon}
              current={route.kind === 'admin'}
              onPick={onPick}
            />
          </div>
        )}
        <div className="mt-auto flex flex-col items-center gap-1.5">
          {/* Below 768 px the bell stands in the header, not on the shelf (attention-push AP-08). */}
          {!isMobile && (
            <RailLink
              href={notificationsPath()}
              label={tCentre('title')}
              name={bellName}
              icon={BellIcon}
              current={route.kind === 'notifications'}
              onPick={onPick}
              tour="notifications"
            >
              {attention !== null && attention > 0 && (
                <RailBadge count={attention} tone="neutral" />
              )}
            </RailLink>
          )}
          <WhatsNewButton triggerClassName={RAIL_BUTTON} onPick={onPick} />
          <div className="flex h-(--chrome-height) shrink-0 items-center justify-center">
            <UserMenu triggerClassName={RAIL_BUTTON} />
          </div>
        </div>
      </nav>
    </div>
  );
}

/** HD-02 in the rail's chrome-row cell, centred on the rail buttons' axis (chat-shell UXRD, SB-12). */
function SidebarToggle() {
  const t = useTranslations('shell.header');
  const tCommon = useTranslations('common');
  const { open, toggleSidebar } = useSidebar();
  const shortcut = useShortcutLabel('toggle-sidebar');

  return (
    <div className="flex h-(--chrome-height) shrink-0 items-center justify-center">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              // A disclosure, not a pressed button: the expanded state shows in its icon, not as a fill.
              className="text-subtle-foreground hover:text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-subtle-foreground aria-expanded:hover:bg-state-hover aria-expanded:hover:text-muted-foreground"
              aria-label={tCommon('sidebar')}
              aria-expanded={open}
              aria-controls={SIDEBAR_ID}
              aria-keyshortcuts="Control+B Meta+B"
              onClick={toggleSidebar}
            />
          }
        >
          {open ? (
            <PanelLeftIcon aria-hidden />
          ) : (
            <PanelLeftOpenIcon aria-hidden />
          )}
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {t(open ? 'sidebarHide' : 'sidebarShow', { shortcut })}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

type RailLinkProps = {
  href: string;
  /** The section's name, in the tooltip and as the accessible name. */
  label: string;
  /** Accessible name in place of the label, when the button carries a count. */
  name?: string;
  icon: LucideIcon;
  /** Current while its screen or one inside it is open. */
  current: boolean;
  onPick: (() => void) | undefined;
  /** The tour step that stands at this button (chat-shell design-news-and-tour.md, KD-5). */
  tour?: TourStepName;
  children?: ReactNode;
};

/** RL-02 / RL-03: a link with its name in a tooltip to the right. */
function RailLink({
  href,
  label,
  name,
  icon: Icon,
  current,
  onPick,
  tour,
  children,
}: RailLinkProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        delay={TOOLTIP_DELAY_MS}
        render={
          <ShellLink
            href={href}
            aria-label={name ?? label}
            aria-current={current ? 'page' : undefined}
            data-tour={tour}
            onClick={onPick}
            className={RAIL_BUTTON}
          />
        }
      >
        <Icon aria-hidden />
        {children}
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
