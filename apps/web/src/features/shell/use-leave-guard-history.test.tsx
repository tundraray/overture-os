import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  isHeld,
  leaveThenGo,
  SCREEN_EDIT,
  useAppPlatform,
  type AppPlatform,
  type ShellServices,
} from '@overture-os/ui';
import { ShellServicesContext } from '@overture-os/ui/testing';

import { TestIntlProvider } from '@/test/intl';
import { act, renderHook, waitFor } from '@/test/render';

import { createWebShellServices } from './create-web-shell-services';
import { useLeaveGuardHistory } from './use-leave-guard-history';
import { WebAppPlatform } from './web-app-platform';

type LeaveGuard = ShellServices['leaveGuard'];

/** Next's router as the browser shows it: it writes the address later, and a step in the history meanwhile cancels that. */
const router = vi.hoisted(() => {
  const START_MS = 20;
  let start: ReturnType<typeof setTimeout> | undefined;

  const later = (write: () => void) => {
    clearTimeout(start);
    start = setTimeout(write, START_MS);
  };

  return {
    cancel: () => clearTimeout(start),
    push: (address: string) =>
      later(() => window.history.pushState({ __NA: true }, '', address)),
    replace: (address: string) =>
      later(() => window.history.replaceState({ __NA: true }, '', address)),
  };
});

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => router,
}));

vi.mock('@/i18n/locale-sync', () => ({ LocaleSync: () => null }));

/** Ends the wait of `back`. Its listener is added before the shell's, which stops the event while a change is held. */
let arrived = (): void => {};
const onStep = () => arrived();

afterEach(() => {
  window.removeEventListener('popstate', router.cancel, true);
  window.removeEventListener('popstate', onStep, true);
});

const back = () =>
  act(
    () =>
      new Promise<void>((resolve) => {
        arrived = resolve;
        window.history.back();
      }),
  );

/** The screen at `from`, over `/start`, with an unsaved change. */
function editAt(from: string) {
  window.history.pushState({ __NA: true }, '', '/start');
  window.history.pushState({ __NA: true }, '', from);
  // Next listens before the shell mounts.
  window.addEventListener('popstate', router.cancel, true);
  window.addEventListener('popstate', onStep, true);
  const services = createWebShellServices();
  const { leaveGuard } = services;

  const { result } = renderHook(
    () => {
      useLeaveGuardHistory();
      return useAppPlatform();
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <TestIntlProvider>
          <ShellServicesContext value={services}>
            <WebAppPlatform services={services}>{children}</WebAppPlatform>
          </ShellServicesContext>
        </TestIntlProvider>
      ),
    },
  );

  act(() => leaveGuard.hold(SCREEN_EDIT, { kind: 'record', name: 'Draft' }));
  return { leaveGuard, platform: result };
}

const leaveWithout =
  (address: string) => (leaveGuard: LeaveGuard, platform: AppPlatform) => {
    leaveThenGo(leaveGuard, () => platform.navigate(address));
    leaveGuard.answer(true);
  };

// Catches: after "Leave without saving" the address goes back to the screen that was left, so the person stays on it;
// or the spare entry stays in the history, and Back needs a second press.
it.each([
  {
    name: 'a new record',
    from: '/library/new/agent',
    to: '/tasks',
    leave: leaveWithout('/tasks'),
  },
  {
    name: 'a deleted record',
    from: '/library/a1',
    to: '/library',
    leave: (leaveGuard: LeaveGuard, platform: AppPlatform) => {
      leaveGuard.release(SCREEN_EDIT);
      platform.navigate('/library', { replace: true });
    },
  },
])('leaving $name takes the place of the spare entry', async (row) => {
  const { leaveGuard, platform } = editAt(row.from);

  await act(async () => row.leave(leaveGuard, platform.current));

  await waitFor(() => expect(window.location.pathname).toBe(row.to));
  await back();
  expect(window.location.pathname).toBe(row.from);
  await back();
  expect(window.location.pathname).toBe('/start');
});

// Catches: Back leaves the screen, or drops the edit, although the person chose to stay; or only the first Back asks.
it('«Stay» after Back keeps the address and the edit', async () => {
  const { leaveGuard } = editAt('/library/a1');

  for (let press = 0; press < 2; press += 1) {
    await back();
    expect(leaveGuard.getState().question).not.toBeNull();
    await act(async () => leaveGuard.answer(false));
  }

  expect(window.location.pathname).toBe('/library/a1');
  expect(isHeld(leaveGuard.getState())).toBe(true);
});
