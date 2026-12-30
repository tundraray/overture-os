'use client';

import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { describeRefusal } from './admin-form';
import { useLogger } from './app-platform';
import { CAPTION } from './documents/form-parts';
import { Switch } from './switch';
import { cn } from './utils';

export type SavingSwitchProps = {
  /** The switch's accessible name, e.g. "On: {name}" in a table row. */
  label: string;
  /**
   * The label while the switch stands off, for a `label` that reads as the on state ("On" / "Off"):
   * the text beside the switch is then true in both positions.
   */
  labelOff?: string;
  /** In a table row the column header names the switch, so the label is read but not shown. */
  labelHidden?: boolean;
  /**
   * The switch's accessible name when the shown label only says its position, e.g. "Plugin “{name}”" beside
   * "On" (plugins UXRD, Accessibility).
   */
  accessibleName?: string;
  /** A hint under the label, the switch's description. */
  hint?: string;
  /** The saved position, read from the resource. */
  checked: boolean;
  /** Saves the new position; on success the caller reads the resource again (Invariant 4). */
  onSave: (checked: boolean) => Promise<void>;
  /** Names the change in the log, e.g. «admin: server enable». */
  logEvent: string;
  /**
   * Switching on needs a confirmation: called in place of the save, the switch stays off. The caller asks and
   * saves by itself; the re-read resource then moves the switch.
   */
  confirmOn?: () => void;
  /** Switching off needs a confirmation, the same way: called in place of the save, the switch stays on. */
  confirmOff?: () => void;
  /** The position cannot be changed here, e.g. the built-in role's admin right (DC-5). */
  disabled?: boolean;
};

/**
 * settings-form, saving in place: the switch saves at once. It stands in its new position and is
 * unavailable until the answer; a refusal moves it back (the switch's own 150 ms transition) and names the
 * reason under it.
 */
export function SavingSwitch({
  label,
  labelOff = label,
  labelHidden = false,
  accessibleName,
  hint,
  checked,
  onSave,
  logEvent,
  confirmOn,
  confirmOff,
  disabled = false,
}: SavingSwitchProps) {
  const tErrors = useTranslations('errors');
  const logger = useLogger();
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const [target, setTarget] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  // A new saved position from the re-read resource replaces the one shown since the save.
  const [savedChecked, setSavedChecked] = useState(checked);
  if (savedChecked !== checked) {
    setSavedChecked(checked);
    setTarget(null);
  }

  async function save(next: boolean): Promise<void> {
    setError(null);
    if (next && confirmOn !== undefined) {
      confirmOn();
      return;
    }
    if (!next && confirmOff !== undefined) {
      confirmOff();
      return;
    }
    setTarget(next);
    setSaving(true);
    try {
      await onSave(next);
    } catch (cause) {
      setTarget(null);
      setError(
        describeRefusal(tErrors, cause, { logEvent, logger })?.text ?? null,
      );
    } finally {
      setSaving(false);
    }
  }

  const shown = target ?? checked;
  const describedBy = [
    hint === undefined ? null : hintId,
    error === null ? null : errorId,
  ]
    .filter((part) => part !== null)
    .join(' ');

  return (
    <div className="flex flex-col gap-1">
      <label className="flex w-fit items-center gap-2">
        <Switch
          checked={shown}
          disabled={saving || disabled}
          aria-label={accessibleName ?? (labelHidden ? label : undefined)}
          aria-labelledby={
            labelHidden || accessibleName !== undefined ? undefined : labelId
          }
          aria-describedby={describedBy === '' ? undefined : describedBy}
          onCheckedChange={(next) => void save(next)}
          className="touch:after:-inset-3"
        />
        {!labelHidden && (
          <span
            id={labelId}
            className={cn(
              // The size is the place's: an admin form's text, a Caption beside a plugin's switch.
              'font-medium text-foreground',
              (saving || disabled) && 'opacity-50',
            )}
          >
            {shown ? label : labelOff}
          </span>
        )}
      </label>
      {hint !== undefined && (
        <p id={hintId} className={cn(CAPTION, 'text-muted-foreground')}>
          {hint}
        </p>
      )}
      {error !== null && (
        <p
          id={errorId}
          role="alert"
          className={cn(CAPTION, 'text-destructive')}
        >
          {error}
        </p>
      )}
    </div>
  );
}
