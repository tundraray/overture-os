'use client';

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import type {
  NotificationPermissionState,
  PushDeviceState,
} from '../../lib/shell/notifications';
import { useShellServices } from '../../lib/shell/shell-services';
import { noSubscription } from '../../no-subscription';

/** What the browser says about itself: the user agent, touch points and whether it runs as the installed app. */
export type BrowserTraits = {
  userAgent: string;
  maxTouchPoints: number;
  standalone: boolean;
};

/**
 * The first line of the "Notifications" section (attention-push UXRD AP-01, AP-03): the iPhone and iPad hint, the
 * device's connection, a browser that shows notifications only in the tab (MC-4), or the live-feed line of a
 * permission other than `granted`.
 */
export type DeviceLine =
  | 'appleHint'
  | 'connecting'
  | 'connected'
  | 'failed'
  | 'tabOnly'
  | Exclude<NotificationPermissionState, 'granted'>;

/**
 * A browser tab on iPhone or iPad, where push reaches only the installed app. iPadOS presents itself as a Mac, so a
 * `Macintosh` with a touch screen is an iPad (DD §Risks).
 */
function isAppleTab({ userAgent, maxTouchPoints, standalone }: BrowserTraits) {
  if (standalone) return false;
  if (/iPhone|iPad|iPod/.test(userAgent)) return true;
  return userAgent.includes('Macintosh') && maxTouchPoints > 1;
}

/** The AP-01 table of the UXRD; an idle device with permission is about to connect, so it reads as connecting. */
export function deviceLine({
  permission,
  pushSupported,
  device,
  browser,
}: {
  permission: NotificationPermissionState;
  pushSupported: boolean;
  device: PushDeviceState;
  browser: BrowserTraits;
}): DeviceLine {
  if (isAppleTab(browser)) return 'appleHint';
  if (permission !== 'granted') return permission;
  if (!pushSupported) return 'tabOnly';
  if (device === 'connected' || device === 'failed') return device;
  return 'connecting';
}

/** The server renders no browser: it has no user agent and is not the installed app. */
const SERVER_TRAITS: BrowserTraits = {
  userAgent: '',
  maxTouchPoints: 0,
  standalone: false,
};
let clientTraits: BrowserTraits | undefined;
/** Read once per page load: none of them changes while the page is open. */
const readTraits = (): BrowserTraits =>
  (clientTraits ??= {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: window.matchMedia('(display-mode: standalone)').matches,
  });

/** The line of this device now; rendered on the server, the browser has no traits. */
export function useDeviceLine(): DeviceLine {
  const { notifications } = useShellServices();
  const permission = useStore(notifications, (state) => state.permission);
  const pushSupported = useStore(notifications, (state) => state.pushSupported);
  const device = useStore(notifications, (state) => state.device);
  const browser = useSyncExternalStore(
    noSubscription,
    readTraits,
    () => SERVER_TRAITS,
  );
  return deviceLine({ permission, pushSupported, device, browser });
}

/** The words of a line; each screen words the iPhone and iPad hint itself. */
export function useDeviceLineText(): (
  line: Exclude<DeviceLine, 'appleHint'>,
) => string {
  const t = useTranslations('account.notifications');
  return (line) => {
    switch (line) {
      case 'connected':
      case 'connecting':
      case 'failed':
      case 'tabOnly':
        return t(`device.${line}`);
      default:
        return t(`browser.${line}`);
    }
  };
}
