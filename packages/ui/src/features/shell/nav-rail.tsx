'use client';

import {
  ClockIcon,
  LibraryBigIcon,
  MessagesSquareIcon,
  ShapesIcon,
  ShieldCheckIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'use-intl';

import {
  adminPath,
  isSpaceRoute,
  libraryPath,
  parseShellRoute,
  schedulesPath,
  spacePath,
  trackerPath,
} from '@overture-os/client';
import { RAIL_BUTTON, SidebarToggle, useSidebar } from '../../sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../tooltip';
import { useAppPath, useLogger } from '../../app-platform';
import { focusShellTarget } from '../../focus';
import { ShellLink } from '../../shell-link';
import { useShortcutLabel } from './use-global-shortcuts';
import { useAdminRight } from '../../lib/shell/use-admin-right';
import { NotificationBell } from './notification-bell';
import { UserMenu } from './user-menu';
import { WhatsNewButton } from './whats-new';
import { TRACKER_ICON } from '../../tracker-icon';

/** `id` of SB-01, the card the rail's "Sidebar" button controls (rendered expanded and collapsed). */
export const SIDEBAR_ID = 'shell-sidebar';

/** Hover shows the name after 300 ms; focus shows it at once (design system, rail-button). */
const TOOLTIP_DELAY_MS = 300;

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
  const logger = useLogger();
  const t = useTranslations('shell');
  const { isMobile } = useSidebar();
  const route = parseShellRoute(useAppPath());
  const adminRight = useAdminRight();
  // As a thread link (UXRD 7.4): a pick from the drawer focuses the page h1; a fine pointer leaves focus be.
  const onPick = isMobile
    ? (): void => {
        onMobilePick();
        focusShellTarget('page-title', logger);
      }
    : undefined;

  return (
    <div
      data-slot="nav-rail"
      className="flex w-(--rail-width) shrink-0 flex-col items-center"
    >
      {!isMobile && (
        <div className="flex h-(--chrome-height) shrink-0 items-center justify-center">
          <SidebarToggleWithTooltip />
        </div>
      )}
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
            href={libraryPath()}
            label={t('sidebar.library')}
            icon={LibraryBigIcon}
            current={route.kind === 'library'}
            onPick={onPick}
          />
          <RailLink
            href={spacePath()}
            label={t('sidebar.space')}
            icon={ShapesIcon}
            current={isSpaceRoute(route)}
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
            <NotificationBell
              variant="rail"
              current={route.kind === 'notifications'}
            />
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

function SidebarToggleWithTooltip() {
  const t = useTranslations('shell.header');
  const tCommon = useTranslations('common');
  const { open } = useSidebar();
  const shortcut = useShortcutLabel('toggle-sidebar');

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <SidebarToggle
            aria-label={tCommon('sidebar')}
            aria-controls={SIDEBAR_ID}
            aria-keyshortcuts="Control+B Meta+B"
          />
        }
      />
      <TooltipContent side="bottom">
        {t(open ? 'sidebarHide' : 'sidebarShow', { shortcut })}
      </TooltipContent>
    </Tooltip>
  );
}

type RailLinkProps = {
  href: string;
  /** The section's name, in the tooltip and as the accessible name. */
  label: string;
  icon: LucideIcon;
  /** Current while its screen or one inside it is open. */
  current: boolean;
  onPick: (() => void) | undefined;
};

/** RL-02 / RL-03: a link with its name in a tooltip to the right. */
function RailLink({ href, label, icon: Icon, current, onPick }: RailLinkProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        delay={TOOLTIP_DELAY_MS}
        render={
          <ShellLink
            href={href}
            aria-label={label}
            aria-current={current ? 'page' : undefined}
            onClick={onPick}
            className={RAIL_BUTTON}
          />
        }
      >
        <Icon aria-hidden />
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
