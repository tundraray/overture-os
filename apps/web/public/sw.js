// Overture OS service worker (docs/code-system/patterns/service-worker.md; attention-push design-web.md, KD-1, KD-3).
// It shows a push and hands its click to a window of Overture OS; the tab does the rest. It imports nothing from the
// app: texts arrive ready in the push, addresses follow `threadPath` and `ACCOUNT_PATH` of `lib/shell-route.ts`.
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
  const attention = payload.kind === 'attention';
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      // A conversation's new notification replaces its previous one (AC-01.5).
      tag: attention ? payload.threadId : TEST_TAG,
      icon: ICON,
      badge: BADGE,
      data: { kind: payload.kind, threadId: payload.threadId },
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
async function openWindow({ kind, threadId }) {
  const windows = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });
  const existing = windows.find(
    (client) => new URL(client.url).pathname !== '/login',
  );
  if (existing) {
    await existing.focus();
    existing.postMessage({ kind, threadId });
    return;
  }
  await self.clients.openWindow(
    kind === 'attention'
      ? `/chat/${encodeURIComponent(threadId)}`
      : '/account#notifications',
  );
}
