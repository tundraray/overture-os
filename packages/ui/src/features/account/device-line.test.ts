// attention-push / web - the rule of the device line AP-01 (DD FR-03, DC-4, Invariants 2, 3; UXRD AP-01, AP-03).

import { describe, expect, it } from 'vitest';

import { deviceLine, type BrowserTraits, type DeviceLine } from './device-line';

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

describe('deviceLine (AP-01)', () => {
  // AC: AC-03.3 "…the section shows whether this device gets notifications with tabs closed, and why not"; DC-4.
  // Catches: an iPad tab that looks like a Mac shown as "can't"; `granted` without push shown as "allowed"; the
  //   installed app on iPhone shown the hint; a failed or connecting device shown as connected.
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
  ])('$name -> $line', ({ line, ...input }) => {
    expect(deviceLine(input)).toBe(line);
  });
});
