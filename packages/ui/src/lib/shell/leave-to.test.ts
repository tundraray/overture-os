import { expect, it, vi } from 'vitest';

import { createLeaveGuard } from '../../documents/leave-guard';

import { leaveTo } from './leave-to';

// Catches: a question that throws the edit away although the screen with it stays, as the address opens in the browser.
it('asks about unsaved changes only when the address takes the place of the screen', () => {
  const leaveGuard = createLeaveGuard();
  leaveGuard.hold('doc', { kind: 'document', title: 'Report' });
  const navigate = vi.fn();
  const arrived = vi.fn();

  const go = (address: string) =>
    leaveTo({
      platform: { navigate, opensHere: (path) => path === '/chat/plan' },
      leaveGuard,
      address,
      arrived,
    });

  go('/library');
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/library');
  expect(leaveGuard.getState().question).toBeNull();

  go('/chat/plan');
  expect(navigate).toHaveBeenCalledOnce();
  expect(leaveGuard.getState().question).not.toBeNull();
  expect(arrived).not.toHaveBeenCalled();
});
