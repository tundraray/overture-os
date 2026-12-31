import { describe, expect, it } from 'vitest';

import { skipBeforeRead } from './use-attention-notifications';

// The level rows moved with `levelAllows` to `packages/contracts`.
const ROWS: readonly {
  name: string;
  permission: NotificationPermission;
  onView: boolean;
  read: boolean;
}[] = [
  { name: 'not granted', permission: 'default', onView: false, read: false },
  { name: 'denied', permission: 'denied', onView: false, read: false },
  { name: 'thread on view', permission: 'granted', onView: true, read: false },
  { name: 'granted, hidden', permission: 'granted', onView: false, read: true },
];

describe('use-attention-notifications', () => {
  it.each(ROWS)('$name -> read $read', ({ permission, onView, read }) => {
    expect(skipBeforeRead({ permission, onView }) === null).toBe(read);
  });
});
