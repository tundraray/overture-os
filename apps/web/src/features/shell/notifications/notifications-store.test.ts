// attention-push / web - the device's connection to push in the `notifications` store (DD KD-2, Flow 1, State Transitions).
// Unit: the browser's `navigator.serviceWorker` and `PushManager` are fakes set by the test; MSW answers /api/push/key and
// PUT /api/push/subscription. The service worker script itself is checked in the browser.

import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '@/test/msw-server';
import { pushApi } from './push-api';
import {
  createNotificationsStore,
  type NotificationsStore,
} from './notifications-store';

const API = 'http://api.test';
const SERVER_KEY = Buffer.from('server-key-now').toString('base64url');
const OLD_KEY = Buffer.from('server-key-before').toString('base64url');

type FakeSubscription = {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer };
  toJSON: () => PushSubscriptionJSON;
  unsubscribe: () => Promise<boolean>;
};

/** One browser: a registration whose push manager holds at most one subscription. */
function fakeBrowser(existingKey: string | null) {
  let made = 0;
  let subscription: FakeSubscription | null = null;
  const subscribeUnder = (key: string): FakeSubscription => {
    made += 1;
    const bytes = Buffer.from(key, 'base64url');
    const own: FakeSubscription = {
      endpoint: `https://fcm.googleapis.com/fcm/send/device-${made}`,
      options: {
        applicationServerKey: bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ),
      },
      toJSON: () => ({
        endpoint: own.endpoint,
        keys: { p256dh: `p256dh-${made}`, auth: `auth-${made}` },
      }),
      unsubscribe: async () => {
        if (subscription === own) subscription = null;
        return true;
      },
    };
    subscription = own;
    return own;
  };
  if (existingKey !== null) subscribeUnder(existingKey);

  const registration = {
    pushManager: {
      getSubscription: async () => subscription,
      subscribe: async ({
        applicationServerKey,
      }: {
        applicationServerKey: string;
      }) => subscribeUnder(applicationServerKey),
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register: async () => registration,
      ready: Promise.resolve(registration),
      getRegistration: async () => registration,
    },
  });
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { permission: 'granted' });
  Object.defineProperty(window, 'isSecureContext', {
    configurable: true,
    value: true,
  });
  return {
    subscription: () => subscription,
    dropSubscription: async () => {
      await subscription?.unsubscribe();
    },
  };
}

/** The server: the key it hands out and every subscription body written, answering `status` to writes. */
function fakeServer() {
  const written: { endpoint: string; language: string }[] = [];
  const answer = { status: 204 };
  server.use(
    http.get(`${API}/api/push/key`, () =>
      HttpResponse.json({ publicKey: SERVER_KEY }),
    ),
    http.put(`${API}/api/push/subscription`, async ({ request }) => {
      const body = (await request.json()) as {
        endpoint: string;
        language: string;
      };
      written.push({ endpoint: body.endpoint, language: body.language });
      return answer.status === 204
        ? new HttpResponse(null, { status: 204 })
        : HttpResponse.json(
            { statusCode: answer.status, errorCode: 'VALIDATION_FAILED' },
            { status: answer.status },
          );
    }),
  );
  return { written, answer };
}

type Context = {
  store: NotificationsStore;
  browser: ReturnType<typeof fakeBrowser>;
  api: ReturnType<typeof fakeServer>;
};

const ROWS: readonly {
  name: string;
  /** The key of the subscription the browser already holds; null — none. */
  browserKey: string | null;
  run: (context: Context) => Promise<void>;
  device: 'connected' | 'failed';
  /** Endpoint and language of each subscription written, in order. */
  written: { endpoint: string; language: string }[];
}[] = [
  {
    name: 'granted, no subscription -> subscribed and written with the language',
    browserKey: null,
    run: ({ store }) => store.connect('ru'),
    device: 'connected',
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'ru',
      },
    ],
  },
  {
    name: 'the write answers 400 -> not connected',
    browserKey: null,
    run: async ({ store, api }) => {
      api.answer.status = 400;
      await store.connect('en');
    },
    device: 'failed',
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
    ],
  },
  {
    name: 'subscription under another key -> resubscribed, the new endpoint written',
    browserKey: OLD_KEY,
    run: ({ store }) => store.connect('en'),
    device: 'connected',
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-2',
        language: 'en',
      },
    ],
  },
  {
    name: 'subscription under the same key -> kept and written',
    browserKey: SERVER_KEY,
    run: ({ store }) => store.connect('en'),
    device: 'connected',
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
    ],
  },
  {
    name: 'back on the tab, the browser lost the subscription -> not connected',
    browserKey: null,
    run: async ({ store, browser }) => {
      await store.connect('en');
      await browser.dropSubscription();
      await store.refresh();
    },
    device: 'failed',
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
    ],
  },
  {
    name: 'not connected and the browser holds a subscription -> connected again',
    browserKey: null,
    run: async ({ store, api }) => {
      api.answer.status = 400;
      await store.connect('en');
      api.answer.status = 204;
      await store.refresh();
    },
    device: 'connected',
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
    ],
  },
  {
    name: 'the interface language changes -> written again in the new language',
    browserKey: null,
    run: async ({ store }) => {
      await store.connect('en');
      await store.connect('ru');
    },
    device: 'connected',
    written: [
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'en',
      },
      {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        language: 'ru',
      },
    ],
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(window, 'isSecureContext');
});

describe('notifications store: device connection (attention-push KD-2)', () => {
  // AC: AC-03.1, AC-03.3; DC-1 (language), DC-2 (another key), DC-3 (a failed step); DD State Transitions.
  // Catches: a refused write left as "connected"; an old subscription written under the new key; a language change
  //   that does not rewrite the subscription; a tab that keeps "connected" after another tab dropped the subscription.
  it.each(ROWS)('$name', async ({ browserKey, run, device, written }) => {
    const browser = fakeBrowser(browserKey);
    const api = fakeServer();
    const store = createNotificationsStore({
      logger: { info: vi.fn(), error: vi.fn() },
      push: pushApi,
    });

    await run({ store, browser, api });

    expect(store.getState().device).toBe(device);
    expect(api.written).toEqual(written);
  });
});
