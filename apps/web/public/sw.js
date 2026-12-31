// Overture OS service worker (docs/code-system/patterns/service-worker.md).
// It shows a push and hands its click to a window of Overture OS; the tab does the rest. It imports nothing from the
// app: texts and the `path` of a notice arrive ready in the push, the other addresses follow `threadPath` of
// `lib/shell-route.ts` and `ACCOUNT_PATH` of `@overture-os/contracts`.
// There is no `fetch` handler, so pages, the API and the event stream pass by it.

/** One tag for the test notification: a new one replaces the previous (uxrd.md AP-04). */
const TEST_TAG = 'overture-os-test';
/** The app-icon variants "Notification icon" (192 px) and "Status bar icon" (96 px). */
const ICON = '/icon-192.png';
const BADGE = '/badge-96.png';

// A new version takes control at once, without closing the tabs.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) =>
  event.waitUntil(self.clients.claim()),
);

self.addEventListener('push', (event) => {
  if (!event.data) return;

  const payload = event.data.json();
  const { kind, threadId, path } = payload;

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      // A new notification of the same conversation or page replaces the previous one.
      tag: threadId ?? path ?? TEST_TAG,
      icon: ICON,
      badge: BADGE,
      data: { kind, threadId, path },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openWindow(event.notification.data));
});

/**
 * Brings a window of Overture OS forward and passes it the click, or opens a new one on the click's address. The
 * sign-in page cannot take the click: a new window opens on the address, and sign-in returns to it through `next`.
 */
async function openWindow(click) {
  const windows = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });

  const existing = windows.find(
    (client) => new URL(client.url).pathname !== '/login',
  );

  if (existing) {
    await existing.focus();
    existing.postMessage(click);
    return;
  }

  await self.clients.openWindow(addressOf(click));
}

/** The address a click leads to: the conversation, the page of a notice, or the section of the test notification. */
function addressOf({ kind, threadId, path }) {
  if (kind === 'attention') return `/chat/${encodeURIComponent(threadId)}`;
  if (kind === 'notice') return path;

  return '/account#notifications';
}
