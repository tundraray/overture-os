import { afterEach, describe, expect, it } from 'vitest';

import {
  isSaveShortcut,
  isShortcutBlocked,
  matchShortcut,
} from './keyboard-shortcuts';

type Keys = Pick<
  KeyboardEventInit,
  'code' | 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'
>;

const NEW_CHAT: Keys = {
  code: 'KeyO',
  key: 'O',
  ctrlKey: true,
  shiftKey: true,
};

const TOGGLE_SIDEBAR: Keys = { code: 'KeyB', key: 'b', ctrlKey: true };
const PALETTE: Keys = { code: 'KeyK', key: 'k', ctrlKey: true };
const NEXT_THREAD: Keys = { code: 'ArrowDown', key: 'ArrowDown', altKey: true };

/** Dispatches a keydown on `target` and returns what `isShortcutBlocked` answers for it. */
function blockedOn(target: Element, keys: Keys): boolean {
  let blocked: boolean | undefined;

  target.addEventListener('keydown', (event) => {
    if (event instanceof KeyboardEvent) blocked = isShortcutBlocked(event);
  });

  target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, ...keys }),
  );

  if (blocked === undefined) {
    throw new Error('keydown did not reach the listener');
  }

  return blocked;
}

function element(
  tag: string,
  attributes: Readonly<Record<string, string>> = {},
): HTMLElement {
  const node = document.createElement(tag);

  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }

  return node;
}

const composer = (): HTMLElement =>
  document.body.appendChild(element('textarea'));

/** The rename field sits inside the `[data-shortcuts-blocked]` wrapper. */
const renameField = (): HTMLElement => {
  const wrapper = document.body.appendChild(
    element('div', { 'data-shortcuts-blocked': '' }),
  );

  return wrapper.appendChild(element('input', { 'aria-label': 'Chat title' }));
};

const DRAWER = {
  role: 'dialog',
  'aria-modal': 'true',
  'data-slot': 'sidebar',
  'data-mobile': 'true',
};

const openLayer = (attributes: Readonly<Record<string, string>>): HTMLElement =>
  document.body.appendChild(element('div', attributes));

afterEach(() => {
  document.body.replaceChildren();
});

describe('isShortcutBlocked — where the global shortcuts do not fire', () => {
  it.each([
    {
      where: 'composer, no layer open',
      setup: () => composer(),
      newChat: false,
      toggleSidebar: false,
    },
    {
      where: 'rename field',
      setup: () => renameField(),
      newChat: true,
      toggleSidebar: true,
    },
    {
      where: 'open alertdialog',
      setup: () => (openLayer({ role: 'alertdialog' }), composer()),
      newChat: true,
      toggleSidebar: true,
    },
    {
      where: 'open drawer: only Ctrl/⌘+B passes, to close it',
      setup: () => openLayer(DRAWER).appendChild(element('a', { href: '/' })),
      newChat: true,
      toggleSidebar: false,
    },
  ])(
    '$where → Ctrl+Shift+O blocked: $newChat, Ctrl+B blocked: $toggleSidebar',
    ({ setup, newChat, toggleSidebar }) => {
      const target = setup();

      expect(blockedOn(target, NEW_CHAT)).toBe(newChat);
      expect(blockedOn(target, TOGGLE_SIDEBAR)).toBe(toggleSidebar);
      // Ctrl/⌘+K and the Alt shortcuts follow the rule of Ctrl/⌘+Shift+O.
      expect(blockedOn(target, PALETTE)).toBe(newChat);
      expect(blockedOn(target, NEXT_THREAD)).toBe(newChat);
    },
  );
});

describe('matchShortcut — only the listed combinations, by physical key', () => {
  it.each([
    { keys: NEW_CHAT, expected: 'new-chat' },
    {
      keys: { code: 'KeyO', key: 'Щ', ctrlKey: true, shiftKey: true },
      expected: 'new-chat',
    },
    { keys: { code: 'KeyO', key: 'o', ctrlKey: true }, expected: null },
    { keys: TOGGLE_SIDEBAR, expected: 'toggle-sidebar' },
    // Alt with Ctrl is AltGr, a typing key; Alt with Shift is another combination.
    {
      keys: {
        code: 'ArrowDown',
        key: 'ArrowDown',
        altKey: true,
        ctrlKey: true,
      },
      expected: null,
    },
  ] satisfies readonly { keys: Keys; expected: string | null }[])(
    '$keys → $expected',
    ({ keys, expected }) => {
      expect(matchShortcut(new KeyboardEvent('keydown', keys))).toBe(expected);
    },
  );
});

describe('isSaveShortcut — Ctrl/⌘+S by physical key', () => {
  it.each([
    { keys: { code: 'KeyS', key: 'ы', metaKey: true }, expected: true },
  ] satisfies readonly { keys: Keys; expected: boolean }[])(
    '$keys → $expected',
    ({ keys, expected }) => {
      expect(isSaveShortcut(new KeyboardEvent('keydown', keys))).toBe(expected);
    },
  );
});
