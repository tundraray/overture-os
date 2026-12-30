import type { StoreApi } from 'zustand/vanilla';

import type {
  Language,
  NotificationLevel,
  PushOutcome,
} from '@overture-os/contracts';

/**
 * What the browser allows (live-feed UXRD LF-04): not asked yet, granted, denied, unavailable on a page
 * without https, or no notifications in this browser at all.
 */
export type NotificationPermissionState =
  'default' | 'granted' | 'denied' | 'insecure' | 'unsupported';

/**
 * The device's connection to push (attention-push design-web.md, State Transitions): `connected` — the server
 * accepted this tab's write of the browser's subscription; `failed` — a step did not work or the browser lost the
 * subscription.
 */
export type PushDeviceState = 'idle' | 'connecting' | 'connected' | 'failed';

export type NotificationsState = {
  permission: NotificationPermissionState;
  /** The browser has a service worker and push: only then is the device connected. */
  pushSupported: boolean;
  device: PushDeviceState;
  /** «×» of the offer LF-03 was pressed in this browser (cookie `aos_notify_offer`, design-web.md KD-6). */
  offerDismissed: boolean;
  /** The server accepted the user's message in this tab: an agent has started work. */
  messageAccepted: boolean;
};

export type NotificationsStore = StoreApi<NotificationsState> & {
  /**
   * Reads the permission and the browser's subscription again: the tab became visible, so a change in the site
   * settings or a subscription dropped by another tab shows; a subscription found while not connected is connected.
   */
  refresh: () => Promise<void>;
  /**
   * Connects the device (Flow 1): registers `/sw.js`, subscribes the browser under the server's key and writes the
   * subscription with `language`. Does nothing without push support or permission.
   */
  connect: (language: Language) => Promise<void>;
  /**
   * Sends the test notification to this browser's subscription (Flow 2). `gone` unsubscribes the browser and leaves
   * the device not connected; a request that failed is logged and answers `unreachable` (DD DC-7). Absent where the
   * app shows its notifications without push: there the test is one of them.
   */
  sendTest?: () => Promise<PushOutcome>;
  /**
   * The endpoint of the browser's subscription, read from the browser now (DD Invariant 4); null without push support
   * or a subscription. A browser error is thrown to the caller.
   */
  endpoint: () => Promise<string | null>;
  /** Asks the browser; call it only from the user's click (UXRD KD-3). Resolves with the new state. */
  ask: () => Promise<NotificationPermissionState>;
  dismissOffer: () => void;
  noteMessageAccepted: () => void;
};

/**
 * The offer LF-03 shows while the browser has not been asked, the user's default level is not `off`, the
 * offer was not dismissed in this browser and an agent has started work from this tab (design-web.md, C3).
 */
export function offerShown(
  state: NotificationsState,
  level: NotificationLevel | undefined,
): boolean {
  return (
    state.permission === 'default' &&
    level !== undefined &&
    level !== 'off' &&
    !state.offerDismissed &&
    state.messageAccepted
  );
}
