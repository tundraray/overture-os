'use client';

import { useEffect } from 'react';
import {
  KeyboardIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  SunIcon,
  type LucideIcon,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import { useTheme } from 'next-themes';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import { ACCOUNT_PATH } from '@overture-os/contracts';
import {
  describeApiError,
  ACCOUNT_THEME_PATH,
  THEME_SECTION_ID,
} from '@overture-os/client';
import type { SpendState } from '@overture-os/client';
import { RailUserMenu } from '../../user-menu';
import { useAppPlatform, useLogger } from '../../app-platform';
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from '../../dropdown-menu';
import { Skeleton } from '../../skeleton';
import { SCREEN_EDIT } from '../../documents/leave-guard';
import type { ShellTranslator } from '../../translators';
import { anchorFocusTarget, focusShellTarget } from '../../focus';
import { formatMonth, type Formatter } from '../../formats';
import { useShellActions } from '../../lib/shell/shell-actions';
import { useShellServices } from '../../lib/shell/shell-services';
import { ShellLink } from '../../shell-link';
import { useCurrentTheme } from './use-current-theme';
import { SECTIONS } from './section-list';
import { useSpend } from './use-spend';

/** The mode next-themes keeps (TM-01); the colour theme is chosen on "My access" (theming UXRD, TP-02). */
const MODES = [
  { value: 'light', label: 'userMenu.modeLight', icon: SunIcon },
  { value: 'dark', label: 'userMenu.modeDark', icon: MoonIcon },
  { value: 'system', label: 'userMenu.modeSystem', icon: MonitorIcon },
] as const satisfies ReadonlyArray<{
  value: string;
  label: Parameters<ShellTranslator>[0];
  icon: LucideIcon;
}>;

type ModeValue = (typeof MODES)[number]['value'];

const isModeValue = (value: unknown): value is ModeValue =>
  MODES.some((mode) => mode.value === value);

/**
 * MC-2 text of SP-01 for the line in the menu's head:
 * "Spending for {month}: {amount}" — "Spending for November: $3.42".
 */
function spendText(
  spend: SpendState,
  t: ShellTranslator,
  format: Formatter,
): string {
  if (spend.kind === 'ready') {
    const { month, costUsd } = spend.spend;
    return t('spend.ready', {
      month: formatMonth(format, month),
      amount: format.number(costUsd, 'usd'),
    });
  }
  return spend.kind === 'error' ? t('spend.unavailable') : t('spend.loading');
}

/**
 * How many servers wait for the user to connect them, for the first time or again. The store keeps its list current;
 * before the first read nothing is shown.
 */
function useToConnectCount(): number {
  const { mcpConnections } = useShellServices();
  return useStore(
    mcpConnections,
    (state) => state.rows.filter((row) => row.status !== 'connected').length,
  );
}

/**
 * The signed-in user's avatar at the bottom of the rail, its name in a
 * tooltip; the menu to its right holds the name, the email and the month's spend, "My access", the mode, the line
 * "Theme: …" to the theme section and "Sign out" — no "Admin panel": it is in the rail.
 * Servers the user has to connect put a `--warning` dot on the avatar and the dot with their count next
 * to "My access".
 */
export function UserMenu({
  triggerClassName,
}: {
  /** The rail button's look, owned by the rail. */
  triggerClassName: string;
}) {
  const logger = useLogger();
  const { theme: mode, setTheme: setMode } = useTheme();
  const colourTheme = useCurrentTheme();
  const tTheme = useTranslations('account.theme');
  const spend = useSpend();
  const t = useTranslations('shell');
  const format = useFormatter();
  const spendLine = spendText(spend, t, format);
  const toConnect = useToConnectCount();
  const { currentUser, leaveGuard } = useShellServices();
  const platform = useAppPlatform();
  const path = platform.usePath();
  const { openShortcuts } = useShellActions();
  const user = useStore(currentUser, (current) => current.user);

  useEffect(() => {
    currentUser.load();
  }, [currentUser]);

  // Unsaved changes are asked about in the app before the session ends: once it has ended, "Stay" would keep
  // another user's form in the tab. "Leave without saving" drops the hold, so the browser asks nothing more; a failed
  // sign-out puts it back, the form is still on screen.
  const signOut = async (): Promise<void> => {
    const { held } = leaveGuard.getState();
    if (!(await leaveGuard.confirmLeave())) return;
    try {
      await platform.signOut();
    } catch (error) {
      logger.error('sign-out failed', describeApiError(error));
      toast.error(t('userMenu.signOutFailed'));
      // The screen's form is still on screen; a document's edit left with its draft.
      const screen = held.find((edit) => edit.key === SCREEN_EDIT);
      if (screen !== undefined) leaveGuard.hold(screen.key, screen.subject);
    }
  };

  return (
    <RailUserMenu
      user={user}
      triggerClassName={triggerClassName}
      toConnect={toConnect}
      onSignOut={() => void signOut()}
      details={
        <p className="flex h-4 items-center text-caption text-muted-foreground tabular-nums">
          {spend.kind === 'loading' ? (
            <>
              <Skeleton aria-hidden className="h-3 w-30" />
              <span className="sr-only">{spendLine}</span>
            </>
          ) : (
            <span className="truncate">{spendLine}</span>
          )}
        </p>
      }
    >
      <DropdownMenuItem render={<ShellLink href={ACCOUNT_PATH} />}>
        <SECTIONS.account.Icon aria-hidden />
        {t(SECTIONS.account.label)}
        {/* The trigger's name already tells a screen reader the count. */}
        {toConnect > 0 && (
          <span
            aria-hidden
            className="ml-auto flex items-center gap-1.5 text-warning tabular-nums"
          >
            <span className="size-1.5 rounded-full bg-warning" />
            {toConnect}
          </span>
        )}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuRadioGroup
        value={mode ?? 'system'}
        onValueChange={(value: unknown) => {
          if (isModeValue(value)) setMode(value);
        }}
      >
        <DropdownMenuLabel>{t('userMenu.mode')}</DropdownMenuLabel>
        {MODES.map(({ value, label, icon: Icon }) => (
          <DropdownMenuRadioItem key={value} value={value} closeOnClick>
            <Icon aria-hidden />
            {t(label)}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuItem
        render={
          <ShellLink
            href={ACCOUNT_THEME_PATH}
            onNavigate={() => {
              // A page that opens focuses the section from its address; the open one is told here.
              if (path === ACCOUNT_PATH)
                focusShellTarget(anchorFocusTarget(THEME_SECTION_ID), logger, {
                  byCommand: true,
                });
            }}
          />
        }
      >
        <PaletteIcon aria-hidden />
        {t('userMenu.theme', {
          theme: tTheme(`names.${colourTheme}`),
        })}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={openShortcuts}>
        <KeyboardIcon aria-hidden />
        {t('userMenu.shortcuts')}
      </DropdownMenuItem>
    </RailUserMenu>
  );
}
