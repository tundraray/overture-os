import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';

import type { NotificationsState } from '../../lib/shell/notifications';
import type { ShellServices } from '../../lib/shell/shell-services';
import { setTestMedia } from '../../testing/page';

import type { DeviceLine } from './device-line';

type BrowserTraits = {
  userAgent: string;
  maxTouchPoints: number;
  standalone: boolean;
};

/** The line of a page loaded anew in `browser`: the page reads the browser once. */
async function lineIn(
  browser: BrowserTraits,
  state: Pick<NotificationsState, 'permission' | 'pushSupported' | 'device'>,
): Promise<DeviceLine> {
  vi.stubGlobal('navigator', {
    userAgent: browser.userAgent,
    maxTouchPoints: browser.maxTouchPoints,
  });

  setTestMedia({
    queries: { '(display-mode: standalone)': browser.standalone },
  });

  vi.resetModules();
  const { ShellServicesContext } = await import('../../lib/shell');
  const { useDeviceLine } = await import('./device-line');

  const services = {
    notifications: createStore(() => state),
  } as unknown as ShellServices;

  const { result } = renderHook(() => useDeviceLine(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ShellServicesContext.Provider value={services}>
        {children}
      </ShellServicesContext.Provider>
    ),
  });

  return result.current;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const DESKTOP: BrowserTraits = {
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
  maxTouchPoints: 0,
  standalone: false,
};

const MAC: BrowserTraits = {
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
  maxTouchPoints: 0,
  standalone: false,
};

const IPAD_TAB: BrowserTraits = { ...MAC, maxTouchPoints: 5 };

const IPHONE_TAB: BrowserTraits = {
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
  maxTouchPoints: 5,
  standalone: false,
};

const IPHONE_APP: BrowserTraits = { ...IPHONE_TAB, standalone: true };

describe('useDeviceLine', () => {
  it.each<{
    name: string;
    permission: 'default' | 'granted' | 'denied' | 'insecure' | 'unsupported';
    pushSupported: boolean;
    device: 'idle' | 'connecting' | 'connected' | 'failed';
    browser: BrowserTraits;
    line: DeviceLine;
  }>([
    {
      name: 'desktop, not asked',
      permission: 'default',
      pushSupported: true,
      device: 'idle',
      browser: DESKTOP,
      line: 'default',
    },
    {
      name: 'desktop, denied',
      permission: 'denied',
      pushSupported: true,
      device: 'idle',
      browser: DESKTOP,
      line: 'denied',
    },
    {
      name: 'granted, no push',
      permission: 'granted',
      pushSupported: false,
      device: 'idle',
      browser: DESKTOP,
      line: 'tabOnly',
    },
    {
      name: 'granted, not started yet',
      permission: 'granted',
      pushSupported: true,
      device: 'idle',
      browser: DESKTOP,
      line: 'connecting',
    },
    {
      name: 'granted, connecting',
      permission: 'granted',
      pushSupported: true,
      device: 'connecting',
      browser: DESKTOP,
      line: 'connecting',
    },
    {
      name: 'granted, connected',
      permission: 'granted',
      pushSupported: true,
      device: 'connected',
      browser: DESKTOP,
      line: 'connected',
    },
    {
      name: 'granted, failed',
      permission: 'granted',
      pushSupported: true,
      device: 'failed',
      browser: DESKTOP,
      line: 'failed',
    },
    {
      name: 'a Mac without touch, granted',
      permission: 'granted',
      pushSupported: true,
      device: 'connected',
      browser: MAC,
      line: 'connected',
    },
    {
      name: 'an iPad tab that looks like a Mac',
      permission: 'unsupported',
      pushSupported: false,
      device: 'idle',
      browser: IPAD_TAB,
      line: 'appleHint',
    },
    {
      name: 'an iPhone tab, granted',
      permission: 'granted',
      pushSupported: true,
      device: 'connected',
      browser: IPHONE_TAB,
      line: 'appleHint',
    },
    {
      name: 'the installed app on iPhone',
      permission: 'default',
      pushSupported: true,
      device: 'idle',
      browser: IPHONE_APP,
      line: 'default',
    },
  ])('$name -> $line', async ({ line, browser, ...state }) => {
    expect(await lineIn(browser, state)).toBe(line);
  });
});
