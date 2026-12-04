'use client';

import { useEffect, useState } from 'react';
import {
  KeyboardIcon,
  KeyRoundIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  SunIcon,
  type LucideIcon,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { describeApiError } from '@/lib/api/api-request';
import { displayName, initialsOf } from '@/features/auth/current-user';
import { logger } from '@/lib/logger';
import { mcpApi } from '@/features/admin/mcp-api';
import { ACCOUNT_PATH, ACCOUNT_THEME_PATH } from '@/lib/shell-route';
import { useCurrentTheme } from '@/features/shell/use-current-theme';
import { formatMonth, type Formatter } from '@/i18n/formats';
import { useSpend, type SpendState } from '@/features/shell/spend';
import { useShellActions, useShellServices } from './shell-actions';
import { SCREEN_EDIT } from './leave-guard';
import { ShellLink } from '@/components/shell-link';

type ShellTranslator = ReturnType<typeof useTranslations<'shell'>>;

/** Marks the user block's trigger (SB-11); focus lands on it once the offer LF-03 is gone (live-feed UXRD). */
export const USER_MENU_ATTRIBUTE = 'data-shell-user-menu';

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
 * UM-01: how many personal-OAuth servers still wait for the employee's sign-in, read when the shell mounts
 * and again after each change of the connections in this tab ("Disconnect" on "My access"). A failed read
 * keeps the last count; before the first read nothing is shown.
 */
function useNeedsAuthCount(): number {
  const [count, setCount] = useState(0);
  const [version, setVersion] = useState(0);
  useEffect(
    () =>
      mcpApi.onConnectionsChanged(() => setVersion((current) => current + 1)),
    [],
  );
  useEffect(() => {
    let current = true;
    mcpApi.connections().then(
      (connections) => {
        if (current)
          setCount(
            connections.filter((row) => row.status === 'needs_auth').length,
          );
      },
      (error: unknown) => {
        if (current)
          logger.error(
            'user menu: mcp connections read failed',
            describeApiError(error),
          );
      },
    );
    return () => {
      current = false;
    };
  }, [version]);
  return count;
}

/** MC-6: the trigger's name for a screen reader. */
function menuLabel(
  t: ShellTranslator,
  name: string | null,
  needsAuth: number,
): string {
  return t('userMenu.label', {
    named: name === null ? 'no' : 'yes',
    name: name ?? '',
    needsAuth,
  });
}

/** Hover shows the name after 300 ms, as on every rail button (design system, rail-button). */
const TOOLTIP_DELAY_MS = 300;

/**
 * UM-01 (SB-11, RL-04) + TM-01 + SP-01: the signed-in employee's avatar at the bottom of the rail, its name in a
 * tooltip; the menu to its right holds the name, the email and the month's spend, "My access", the mode, the line
 * "Theme: …" to the theme section and "Sign out" — no "Admin panel": it is in the rail (RL-03).
 * Servers waiting for the employee's sign-in put a `--warning` dot on the avatar and the dot with their count next
 * to "My access".
 */
export function UserMenu({
  triggerClassName,
}: {
  /** The rail button's look, owned by the rail. */
  triggerClassName: string;
}) {
  const { theme: mode, setTheme: setMode } = useTheme();
  const colourTheme = useCurrentTheme();
  const tTheme = useTranslations('account.theme');
  const spend = useSpend();
  const t = useTranslations('shell');
  const format = useFormatter();
  const spendLine = spendText(spend, t, format);
  const needsAuth = useNeedsAuthCount();
  const { currentUser, leaveGuard } = useShellServices();
  const { openShortcuts } = useShellActions();
  const user = useStore(currentUser, (current) => current.user);
  const name = user === null ? null : displayName(user);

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
      await currentUser.signOut();
    } catch (error) {
      logger.error('sign-out failed', describeApiError(error));
      toast.error(t('userMenu.signOutFailed'));
      // The screen's form is still on screen; a document's edit left with its draft.
      const screen = held.find((edit) => edit.key === SCREEN_EDIT);
      if (screen !== undefined) leaveGuard.hold(screen.key, screen.subject);
    }
  };

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          delay={TOOLTIP_DELAY_MS}
          render={
            <DropdownMenuTrigger
              {...{ [USER_MENU_ATTRIBUTE]: '' }}
              aria-label={menuLabel(t, name, needsAuth)}
              className={triggerClassName}
            />
          }
        >
          <Avatar aria-hidden>
            <AvatarFallback>
              {name === null ? '' : initialsOf(name)}
            </AvatarFallback>
            {needsAuth > 0 && (
              <span className="absolute top-0 right-0 size-1.5 rounded-full bg-warning" />
            )}
          </Avatar>
        </TooltipTrigger>
        {name !== null && (
          <TooltipContent side="right" sideOffset={8}>
            {name}
          </TooltipContent>
        )}
      </Tooltip>
      <DropdownMenuContent
        side="right"
        align="end"
        sideOffset={12}
        className="w-auto min-w-55"
      >
        <div className="px-1.5 py-1">
          {user === null ? (
            <div aria-hidden className="flex flex-col gap-1.5 py-0.5">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3 w-36" />
            </div>
          ) : (
            <>
              <p className="truncate text-sm font-medium">
                {displayName(user)}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {user.email}
              </p>
            </>
          )}
          {/* Fixed line height: the skeleton and the text occupy the same box, so nothing shifts. */}
          <p className="flex h-4 items-center text-xs text-muted-foreground tabular-nums">
            {spend.kind === 'loading' ? (
              <>
                <Skeleton aria-hidden className="h-3 w-30" />
                <span className="sr-only">{spendLine}</span>
              </>
            ) : (
              <span className="truncate">{spendLine}</span>
            )}
          </p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<ShellLink href={ACCOUNT_PATH} />}>
          <KeyRoundIcon aria-hidden />
          {t('userMenu.myAccess')}
          {/* The trigger's name already tells a screen reader the count. */}
          {needsAuth > 0 && (
            <span
              aria-hidden
              className="ml-auto flex items-center gap-1.5 text-warning tabular-nums"
            >
              <span className="size-1.5 rounded-full bg-warning" />
              {needsAuth}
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
        <DropdownMenuItem render={<ShellLink href={ACCOUNT_THEME_PATH} />}>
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
        <DropdownMenuItem onClick={() => void signOut()}>
          <LogOutIcon aria-hidden />
          {t('userMenu.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
