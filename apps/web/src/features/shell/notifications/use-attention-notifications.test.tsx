// live-feed / web - the shell hook that turns an `attention` event into a browser notification.
// Design Doc: docs/features/live-feed/design-web.md (KD-5, "web - an attention event becomes a notification", Flow 3). PRD: docs/features/live-feed/prd.md.
// Generated: 2026-11-28 | Part: web | Test type: Unit (hook under renderHook / RTL with the test live source, MSW for GET /api/threads/:id,
//   a stub `globalThis.Notification` that records its calls; the clock and visibility state are set by the test)
//
// Not tested: that the browser replaces a notification with the same tag across tabs and shows a toast (AC-09.2 across tabs,
// spike S-2: needs three real tabs), click focus (browser behaviour), the server rule that a subagent gives no `attention` (AC-08.3, server part).

import { describe, expect, it } from 'vitest';
import type { NotificationPermissionState } from '@/features/shell/notifications/notifications-store';
import { skipBeforeRead } from './use-attention-notifications';

// The level rows moved with `levelAllows` to `packages/contracts` (attention-push KD-5).
const ROWS: readonly {
  name: string;
  permission: NotificationPermissionState;
  onView: boolean;
  read: boolean;
}[] = [
  { name: 'not granted', permission: 'default', onView: false, read: false },
  { name: 'denied', permission: 'denied', onView: false, read: false },
  { name: 'thread on view', permission: 'granted', onView: true, read: false },
  { name: 'granted, hidden', permission: 'granted', onView: false, read: true },
];

describe('use-attention-notifications (KD-5)', () => {
  // AC: AC-08.1 "…the browser asks for permission only after the employee's own action…" (no request without permission)
  // AC: AC-09.1 "Given the conversation is open in a visible tab, when its agent finishes, then no tab shows a notification…" (this tab's half)
  // Behavior: attention -> checks in order: permission granted; this tab does not show the thread on view -> read of the
  //   thread only after both checks.
  // Rows (permission, tab -> thread read?):
  //   - not granted, any                         -> no read
  //   - granted, thread on view in the main area -> no read
  //   - granted, hidden                          -> read
  // Catches: a request sent by a tab that has no permission; a notification for a conversation the employee is looking at.
  // @category: core-functionality
  // @dependency: skipBeforeRead
  // @complexity: low
  it.each(ROWS)(
    'AC-08.1 AC-09.1: $name -> read $read',
    ({ permission, onView, read }) => {
      expect(skipBeforeRead({ permission, onView }) === null).toBe(read);
    },
  );

  // AC: AC-08.2 "…the browser shows a notification with the conversation title and the event in the interface language, without the reply text."
  // AC: AC-09.2 "…three tabs… the browser shows one notification." (web half: the tag is the thread id)
  // Behavior: an allowed event → one `new Notification(title, { tag: thread id, body: event text in the UI language })`; the title
  //   is the thread title, «New chat» when it has none; the body carries one of three event texts and nothing from the reply;
  //   a failing thread read → no notification and one log record with ids and no title.
  // Catches: a tag other than the thread id (three tabs show three toasts); the thread title or answer text of the reply in the
  //   log or body; an untitled thread shown with an empty title; a read error that throws out of the event handler.
  // @category: core-functionality
  // @dependency: useAttentionNotifications, next-intl, MSW, stub Notification, logger
  // @complexity: medium
  it.todo(
    'AC-08.2 AC-09.2: the notification carries the thread title (or «New chat»), the event text and tag = thread id; a failed read shows nothing',
  );
});
