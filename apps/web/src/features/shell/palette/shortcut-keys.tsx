'use client';

import { useTranslations } from 'next-intl';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  SHORTCUT_GROUPS,
  shortcutKeys,
  type Shortcut,
} from '@/lib/keyboard-shortcuts';
import { cn } from '@/lib/utils';
import { useApplePlatform } from '../use-global-shortcuts';
import { useShellActions, useShellDialog } from '../shell-actions';

/** The spoken word of a modifier plaque (MC-13); a key that is not a modifier is read as it shows. */
const SPOKEN_KEYS = {
  Ctrl: 'ctrl',
  Alt: 'alt',
  Shift: 'shift',
  '⌘': 'command',
  '⌥': 'option',
  '⇧': 'shift',
} as const;

const isModifier = (key: string): key is keyof typeof SPOKEN_KEYS =>
  key in SPOKEN_KEYS;

/** The shortcut said in words, «Ctrl Shift O» or «Command Shift O» (shortcut-keys.md, Accessibility). */
export function useSpokenShortcut(): (shortcut: Shortcut) => string {
  const t = useTranslations('shell.shortcuts.keys');
  const apple = useApplePlatform();
  return (shortcut) =>
    shortcutKeys(shortcut, apple)
      .map((key) => (isModifier(key) ? t(SPOKEN_KEYS[key]) : key))
      .join(' ');
}

/**
 * The plaques of a shortcut (shortcut-keys.md, «В строке»): one `kbd` per key, ⌘ ⌥ ⇧ on macOS. They are not
 * interactive; the caller puts the spoken shortcut into its own name.
 */
export function ShortcutKeys({
  shortcut,
  className,
}: {
  shortcut: Shortcut;
  className?: string;
}) {
  const apple = useApplePlatform();
  return (
    <kbd aria-hidden className={cn('flex shrink-0 gap-0.5', className)}>
      {shortcutKeys(shortcut, apple).map((key) => (
        <kbd
          key={key}
          className="flex h-4.5 min-w-4.5 items-center justify-center rounded-sm bg-muted px-1 font-sans text-xs text-muted-foreground tabular-nums"
        >
          {key}
        </kbd>
      ))}
    </kbd>
  );
}

/**
 * HO-13: the "Keyboard shortcuts" window (shortcut-keys.md, «Окно»), its rows built from the shortcut table in the
 * groups «Everywhere» and «In a conversation». Below 768 px the dialog is a bottom sheet; focus starts on «✕», its one
 * tabbable element, and goes back where it was when the window closes.
 */
export function ShortcutsDialog() {
  const t = useTranslations('shell.shortcuts');
  const open = useShellDialog() === 'shortcuts';
  const { closeShellDialog } = useShellActions();
  const spoken = useSpokenShortcut();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeShellDialog();
      }}
    >
      <DialogContent
        size="wide"
        // The shell's shortcuts stand aside while it is open (KD-4); Base UI does not mark the dialog modal itself.
        aria-modal="true"
        className="max-h-[80dvh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        {SHORTCUT_GROUPS.map(({ group, shortcuts }) => (
          <table key={group} className="w-full text-sm">
            <caption className="h-7 text-left text-xs font-medium text-muted-foreground">
              {t(`groups.${group}`)}
            </caption>
            <thead className="sr-only">
              <tr>
                <th scope="col">{t('action')}</th>
                <th scope="col">{t('shortcut')}</th>
              </tr>
            </thead>
            <tbody>
              {shortcuts.map((shortcut) => (
                <tr key={shortcut} className="h-8">
                  <td className="text-foreground">{t(`names.${shortcut}`)}</td>
                  <td className="w-px">
                    <span className="sr-only">{spoken(shortcut)}</span>
                    <ShortcutKeys shortcut={shortcut} className="justify-end" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </DialogContent>
    </Dialog>
  );
}
