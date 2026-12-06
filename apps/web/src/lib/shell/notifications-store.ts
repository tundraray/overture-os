import type {
  Language,
  NotificationLevel,
  PushOutcome,
} from '@overture-os/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { describeApiError } from '@/lib/api/api-request';
import type { logger as appLogger } from '@/lib/logger';
import type { PushApi } from '@/features/shell/notifications/push-api';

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
  /** The server accepted the employee's message in this tab: an agent has started work. */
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
   * the device not connected; a request that failed is logged and answers `unreachable` (DD DC-7).
   */
  sendTest: () => Promise<PushOutcome>;
  /**
   * The endpoint of the browser's subscription, read from the browser now (DD Invariant 4); null without push support
   * or a subscription. A browser error is thrown to the caller.
   */
  endpoint: () => Promise<string | null>;
  /** Asks the browser; call it only from the employee's click (UXRD KD-3). Resolves with the new state. */
  ask: () => Promise<NotificationPermissionState>;
  dismissOffer: () => void;
  noteMessageAccepted: () => void;
};

/** design-web.md, Contract Definitions: name, value, path and a year's life of the offer cookie. */
const OFFER_COOKIE = 'aos_notify_offer';
const OFFER_COOKIE_VALUE = 'dismissed';
const OFFER_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** The shell services are also built during server rendering, where there is no browser to ask. */
function readPermission(): NotificationPermissionState {
  if (typeof window === 'undefined') return 'unsupported';
  if (!window.isSecureContext) return 'insecure';
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

function readPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

/** URL-safe base64 without padding, the form the server hands its public key in. */
function base64Url(buffer: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** A connection step that failed; the log names the step, never an endpoint or a key (DD Invariant 4). */
class ConnectStepError extends Error {
  constructor(
    readonly step: string,
    readonly failure: unknown,
  ) {
    super(`push connection failed at ${step}`);
  }
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new ConnectStepError(name, error);
  }
}

/** The browser's subscription of this site's registration, read at the moment it is needed. */
async function browserSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Log-safe description of a failed step: the API classification, or the browser error's name. */
const describeFailure = (error: unknown) => ({
  ...describeApiError(error),
  error: error instanceof Error ? error.name : 'unknown',
});

function readOfferDismissed(): boolean {
  if (typeof document === 'undefined') return false;
  return document.cookie
    .split('; ')
    .includes(`${OFFER_COOKIE}=${OFFER_COOKIE_VALUE}`);
}

/**
 * The offer LF-03 shows while the browser has not been asked, the employee's default level is not `off`, the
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

/**
 * Browser permission, the offer and the device's connection to push, read by the offer, the "Notifications" section
 * and a conversation's submenu (live-feed design-web.md, KD-5, KD-6; attention-push design-web.md, KD-2). The
 * permission is read at creation, after the browser's answer and on `refresh`.
 */
export function createNotificationsStore({
  logger,
  push,
}: {
  logger: Pick<typeof appLogger, 'info' | 'error'>;
  push: PushApi;
}): NotificationsStore {
  const state = createStore<NotificationsState>()(() => ({
    permission: readPermission(),
    pushSupported: readPushSupported(),
    device: 'idle',
    offerDismissed: readOfferDismissed(),
    messageAccepted: false,
  }));
  // The language of the last connection: a reconnection on return to the tab writes the subscription in it.
  let language: Language | null = null;

  const subscribe = async (
    registration: ServiceWorkerRegistration,
    publicKey: string,
  ): Promise<PushSubscription> => {
    const held = await registration.pushManager.getSubscription();
    const heldKey = held?.options.applicationServerKey;
    if (held !== null && heldKey && base64Url(heldKey) === publicKey)
      return held;
    if (held !== null) {
      logger.info('push: subscription under another key, resubscribing');
      await held.unsubscribe();
    }
    return registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    });
  };

  const save = async (
    subscription: PushSubscription,
    next: Language,
  ): Promise<void> => {
    const { keys } = subscription.toJSON();
    if (keys?.p256dh === undefined || keys.auth === undefined)
      throw new Error('subscription has no keys');
    await push.saveSubscription({
      endpoint: subscription.endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
      language: next,
    });
  };

  const connect = async (next: Language): Promise<void> => {
    const { pushSupported, permission } = state.getState();
    if (!pushSupported || permission !== 'granted') return;
    language = next;
    state.setState({ device: 'connecting' });
    logger.info('push: connecting', { language: next });
    try {
      await step('register', () => navigator.serviceWorker.register('/sw.js'));
      const registration = await step(
        'ready',
        () => navigator.serviceWorker.ready,
      );
      const publicKey = await step('key', push.key);
      const subscription = await step('subscribe', () =>
        subscribe(registration, publicKey),
      );
      await step('save', () => save(subscription, next));
      state.setState({ device: 'connected' });
      logger.info('push: connected', { language: next });
    } catch (error) {
      const failed =
        error instanceof ConnectStepError
          ? error
          : new ConnectStepError('unknown', error);
      logger.error('push: connection failed', {
        step: failed.step,
        ...describeFailure(failed.failure),
      });
      state.setState({ device: 'failed' });
    }
  };

  const sendTest = async (): Promise<PushOutcome> => {
    let held: PushSubscription | null;
    let outcome: PushOutcome;
    try {
      held = await browserSubscription();
      if (held === null) {
        logger.info('push: test without a subscription in the browser');
        state.setState({ device: 'failed' });
        return 'gone';
      }
      outcome = await push.sendTest(held.endpoint);
    } catch (error) {
      logger.error('push: test send failed', describeFailure(error));
      return 'unreachable';
    }
    logger.info('push: test sent', { outcome });
    if (outcome !== 'gone') return outcome;
    // Other tabs of this browser see the disconnection on return through the subscription check (DD DC-6).
    state.setState({ device: 'failed' });
    try {
      await held.unsubscribe();
    } catch (error) {
      logger.error(
        'push: unsubscribing after gone failed',
        describeFailure(error),
      );
    }
    return outcome;
  };

  const refresh = async (): Promise<void> => {
    const permission = readPermission();
    if (permission !== state.getState().permission)
      state.setState({ permission });
    const { pushSupported, device } = state.getState();
    if (!pushSupported || permission !== 'granted') return;
    if (device !== 'connected' && device !== 'failed') return;
    let held: PushSubscription | null;
    try {
      held = await browserSubscription();
    } catch (error) {
      logger.error('push: subscription check failed', describeFailure(error));
      return;
    }
    if (held === null && device === 'connected') {
      logger.info('push: the browser has no subscription any more');
      state.setState({ device: 'failed' });
    } else if (held !== null && device === 'failed' && language !== null) {
      logger.info('push: the browser holds a subscription, connecting again');
      await connect(language);
    }
  };

  return Object.assign(state, {
    refresh,
    connect,
    sendTest,
    endpoint: async (): Promise<string | null> => {
      if (!readPushSupported()) return null;
      return (await browserSubscription())?.endpoint ?? null;
    },
    ask: async (): Promise<NotificationPermissionState> => {
      const answer = await Notification.requestPermission();
      logger.info('notifications: browser answered', { answer });
      await refresh();
      return state.getState().permission;
    },
    dismissOffer: (): void => {
      document.cookie = `${OFFER_COOKIE}=${OFFER_COOKIE_VALUE}; path=/; max-age=${OFFER_COOKIE_MAX_AGE}`;
      logger.info('notifications: offer dismissed');
      state.setState({ offerDismissed: true });
    },
    noteMessageAccepted: (): void => {
      if (!state.getState().messageAccepted)
        state.setState({ messageAccepted: true });
    },
  });
}
