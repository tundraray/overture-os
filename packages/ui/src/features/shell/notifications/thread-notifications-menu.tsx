'use client';

import { BellIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import { NOTIFICATIONS_SECTION_ID } from '@overture-os/client';
import {
  ACCOUNT_PATH,
  NotificationLevelSchema,
  type NotificationLevel,
} from '@overture-os/contracts';

import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  MENU_ROW,
} from '../../../dropdown-menu';
import type { NotificationPermissionState } from '../../../lib/shell/notifications';
import { ShellLink } from '../../../shell-link';
import { useMediaQuery } from '../../../use-media-query';

/** What a row's submenu needs from the shell: the user's default, the browser's state and the two actions. */
export type RowNotifications = {
  /** `null` while the user is not read: the submenu waits for it, its first item names the default. */
  defaultLevel: NotificationLevel | null;
  permission: NotificationPermissionState;
  /** Asks the browser for its notifications. */
  onEnable: () => void;
  /** Saves the level, `null` — as the default; the menu closes at once (KD-7). */
  onChoose: (level: NotificationLevel | null) => void;
};

/** The radio value of "Default": a radio item needs a value, the contract's is `null`. */
const AS_DEFAULT = 'default';

/** LF-06: the conversation is silent — its own `off`, or "Default" with the default `off`. */
export const isSilent = (
  level: NotificationLevel | null,
  defaultLevel: NotificationLevel | null,
): boolean => (level ?? defaultLevel) === 'off';

/**
 * LF-05 of the live-feed UXRD: "Notifications" in a row's «⋯» menu, a radio group of four levels (MC-7) whose choice saves
 * and closes the menu, and under a line the item the browser's state calls for: "Turn on in browser" while not asked,
 * nothing once granted, MC-8 to the section LF-04 otherwise. From 640 px the submenu opens beside the menu, below it
 * above its item, so "Delete" under the item stays in view. The checked level is the row's, so after a failed save the old mark stays.
 */
export function ThreadNotificationsMenu({
  level,
  notifications,
}: {
  level: NotificationLevel | null;
  notifications: RowNotifications;
}) {
  const t = useTranslations('shell.thread');
  const tLevel = useTranslations('account.notifications.level');
  const wide = useMediaQuery('(min-width: 640px)');
  const { defaultLevel, permission, onEnable, onChoose } = notifications;

  if (defaultLevel === null) return null;

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className={MENU_ROW}>
        <BellIcon aria-hidden />
        {t('notifications')}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        side={wide ? 'right' : 'top'}
        align={wide ? 'start' : 'end'}
        className="min-w-56"
      >
        <DropdownMenuRadioGroup
          value={level ?? AS_DEFAULT}
          onValueChange={(value: unknown) => {
            if (value === AS_DEFAULT) {
              onChoose(null);
              return;
            }
            const parsed = NotificationLevelSchema.safeParse(value);
            if (parsed.success) onChoose(parsed.data);
          }}
        >
          <DropdownMenuRadioItem
            value={AS_DEFAULT}
            closeOnClick
            className={MENU_ROW}
          >
            {t('levelDefault', { level: tLevel(defaultLevel) })}
          </DropdownMenuRadioItem>
          {NotificationLevelSchema.options.map((option) => (
            <DropdownMenuRadioItem
              key={option}
              value={option}
              closeOnClick
              className={MENU_ROW}
            >
              {tLevel(option)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {permission !== 'granted' && (
          <>
            <DropdownMenuSeparator />
            <BrowserNotificationAction
              permission={permission}
              onEnable={onEnable}
            />
          </>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** «Turn on in browser» while not asked, then the way to the account's section. */
function BrowserNotificationAction({
  permission,
  onEnable,
}: Pick<RowNotifications, 'permission' | 'onEnable'>) {
  const t = useTranslations('shell.thread');
  if (permission === 'default')
    return (
      <DropdownMenuItem onClick={onEnable} className={MENU_ROW}>
        {t('enableInBrowser')}
      </DropdownMenuItem>
    );
  return (
    <DropdownMenuItem
      className={MENU_ROW}
      render={
        <ShellLink href={`${ACCOUNT_PATH}#${NOTIFICATIONS_SECTION_ID}`} />
      }
    >
      {t('browserBlocked')}
    </DropdownMenuItem>
  );
}
