'use client';

import {
  NavRail as ShellRail,
  RAIL_BUTTON,
  SidebarToggle,
  useSidebar,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@overture-os/ui';
import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import {
  BellIcon,
  ClockIcon,
  LibraryBigIcon,
  MessagesSquareIcon,
  ShapesIcon,
  ShieldCheckIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ShellLink } from '@/components/shell-link';

import { useShortcutLabel } from '@/features/shell/use-global-shortcuts';
import { focusShellTarget } from '@/lib/focus';
import {
  adminPath,
  isSpaceRoute,
  libraryPath,
  notificationsPath,
  parseShellRoute,
  schedulesPath,
  spacePath,
  trackerPath,
} from '@/lib/shell-route';
import { useAdminRight } from '@/lib/shell/use-admin-right';
import type { TourStepName } from '@/lib/shell/tour-step';
import { useAttentionTotal, useBellName } from './notification-bell';
import { RailBadge } from './rail-badge';
import { UserMenu } from './user-menu';
import { WhatsNewButton } from './whats-new';
import { TRACKER_ICON } from '@/features/tracker/task-card';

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
  const t = useTranslations('shell');
  const { isMobile } = useSidebar();
  const route = parseShellRoute(usePathname());
  const adminRight = useAdminRight();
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
    <ShellRail
      label={t('rail.label')}
      toggle={<SidebarToggleWithTooltip />}
      actions={
        <>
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
                <RailBadge count={attention} />
              )}
            </RailLink>
          )}
          <WhatsNewButton triggerClassName={RAIL_BUTTON} onPick={onPick} />
        </>
      }
      profile={<UserMenu triggerClassName={RAIL_BUTTON} />}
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
    </ShellRail>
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
