/**
 * The global shortcuts of the shell (chat-shell UXRD 7.3, FR-22; history-organisation HO-12; chat-elements EL-10); no
 * other combination is taken from the browser.
 */
export type Shortcut =
  | 'palette'
  | 'shortcuts'
  | 'new-chat'
  | 'toggle-sidebar'
  | 'previous-thread'
  | 'next-thread'
  | 'composer'
  | 'previous-tab'
  | 'next-tab'
  | 'find-in-conversation';

/** A combination: Ctrl/⌘ or Alt, maybe Shift, and the key by its position (`event.code`) with the label it shows. */
type Combination = {
  modifier: 'primary' | 'alt';
  shift: boolean;
  code: string;
  key: string;
};

const COMBINATIONS: Readonly<Record<Shortcut, Combination>> = {
  palette: { modifier: 'primary', shift: false, code: 'KeyK', key: 'K' },
  shortcuts: { modifier: 'primary', shift: false, code: 'Slash', key: '/' },
  'new-chat': { modifier: 'primary', shift: true, code: 'KeyO', key: 'O' },
  'toggle-sidebar': {
    modifier: 'primary',
    shift: false,
    code: 'KeyB',
    key: 'B',
  },
  'previous-thread': {
    modifier: 'alt',
    shift: false,
    code: 'ArrowUp',
    key: '↑',
  },
  'next-thread': {
    modifier: 'alt',
    shift: false,
    code: 'ArrowDown',
    key: '↓',
  },
  composer: { modifier: 'alt', shift: false, code: 'Enter', key: 'Enter' },
  'previous-tab': {
    modifier: 'alt',
    shift: false,
    code: 'BracketLeft',
    key: '[',
  },
  'next-tab': {
    modifier: 'alt',
    shift: false,
    code: 'BracketRight',
    key: ']',
  },
  'find-in-conversation': {
    modifier: 'primary',
    shift: false,
    code: 'KeyF',
    key: 'F',
  },
};

/** The rows of the "Keyboard shortcuts" window by group (HO-13), in the order of HO-12. */
export const SHORTCUT_GROUPS: ReadonlyArray<{
  group: 'everywhere' | 'conversation';
  shortcuts: readonly Shortcut[];
}> = [
  {
    group: 'everywhere',
    shortcuts: ['palette', 'shortcuts', 'new-chat', 'toggle-sidebar'],
  },
  {
    group: 'conversation',
    shortcuts: [
      'previous-thread',
      'next-thread',
      'composer',
      'previous-tab',
      'next-tab',
      'find-in-conversation',
    ],
  },
];

/** Layers that suspend the global shortcuts while open. */
const MODAL_LAYER_SELECTOR =
  '[role="alertdialog"], [role="menu"], [role="dialog"][aria-modal="true"]';

/** The mobile drawer SB-13 (`ui/sidebar.tsx`): Ctrl/⌘+B still closes it. */
const DRAWER_SELECTOR = '[data-slot="sidebar"][data-mobile="true"]';

/** SB-08 and any other input that must keep every keystroke. */
const BLOCKED_AREA_SELECTOR = '[data-shortcuts-blocked]';

const ALL_SHORTCUTS: readonly Shortcut[] = SHORTCUT_GROUPS.flatMap(
  (group) => group.shortcuts,
);

/** What a combination is matched on; a DOM and a React keydown both carry it. */
type KeyPress = Pick<
  KeyboardEvent,
  'code' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'
>;

const pressed = (event: KeyPress, combination: Combination): boolean =>
  event.code === combination.code &&
  event.shiftKey === combination.shift &&
  (combination.modifier === 'primary'
    ? (event.ctrlKey || event.metaKey) && !event.altKey
    : event.altKey && !event.ctrlKey && !event.metaKey);

/** Ctrl/⌘+S of an editor: a local shortcut while the focus is inside it, not a shortcut of the shell. */
const SAVE: Combination = {
  modifier: 'primary',
  shift: false,
  code: 'KeyS',
  key: 'S',
};

/**
 * The shortcut of a keydown, matched by `event.code`, so the physical key works in any keyboard layout (Cyrillic
 * included); extra modifiers make it a different combination left to the browser — Alt with Ctrl is AltGr, a typing key.
 */
export function matchShortcut(event: KeyboardEvent): Shortcut | null {
  return (
    ALL_SHORTCUTS.find((shortcut) => pressed(event, COMBINATIONS[shortcut])) ??
    null
  );
}

/** Whether a keydown is Ctrl/⌘+S, matched by `event.code` like the shell's shortcuts, so it works in any layout. */
export function isSaveShortcut(event: KeyPress): boolean {
  return pressed(event, SAVE);
}

/**
 * Whether a global shortcut must not fire for this keydown: typing inside `[data-shortcuts-blocked]`, or an
 * open alertdialog, menu or modal dialog. The open drawer does not block Ctrl/⌘+B, which closes it.
 */
export function isShortcutBlocked(event: KeyboardEvent): boolean {
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest(BLOCKED_AREA_SELECTOR) !== null
  )
    return true;

  const drawerPasses = matchShortcut(event) === 'toggle-sidebar';
  return Array.from(document.querySelectorAll(MODAL_LAYER_SELECTOR)).some(
    (layer) => !(drawerPasses && layer.matches(DRAWER_SELECTOR)),
  );
}

/** What the platform check reads: `navigator.userAgentData.platform` where available, else `navigator.platform`. */
export type PlatformSource = { platform: string; userAgentData?: unknown };

function userAgentDataPlatform(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null || !('platform' in data))
    return undefined;
  return typeof data.platform === 'string' ? data.platform : undefined;
}

/** macOS and iOS show ⌘ in shortcut hints. */
export function isApplePlatform(source: PlatformSource): boolean {
  const platform =
    userAgentDataPlatform(source.userAgentData) ?? source.platform;
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** The keys of a shortcut as its plaques show them (shortcut-keys.md): ⌘ ⌥ ⇧ on macOS, words elsewhere. */
export function shortcutKeys(shortcut: Shortcut, apple: boolean): string[] {
  const { modifier, shift, key } = COMBINATIONS[shortcut];
  const keys = [
    modifier === 'primary' ? (apple ? '⌘' : 'Ctrl') : apple ? '⌥' : 'Alt',
  ];
  if (shift) keys.push(apple ? '⇧' : 'Shift');
  keys.push(key);
  return keys;
}

/** Hint text for tooltips (chat-shell HD-01): «Ctrl+Shift+O», «⌘+B», «⌥+↓». */
export function shortcutLabel(shortcut: Shortcut, apple: boolean): string {
  const { shift } = COMBINATIONS[shortcut];
  const keys = shortcutKeys(shortcut, apple);
  // A tooltip keeps Shift as a word on every system.
  if (shift) keys[1] = 'Shift';
  return keys.join('+');
}
