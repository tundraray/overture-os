'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { describeApiError } from '@overture-os/client';

import { useLogger } from '../../app-platform';
import { RadioGroup } from '../../radio-group';

/** Moves the focus to the checked option inside `container`, or to its first option when none is checked. */
export function focusChecked(container: HTMLElement | null): void {
  const option =
    container?.querySelector<HTMLElement>(
      '[role="radio"][aria-checked="true"]',
    ) ?? container?.querySelector<HTMLElement>('[role="radio"]');

  option?.focus();
}

/**
 * A radio choice saved at once (settings-form, saving in place), with its hint or failure line under it. A refusal
 * checks the saved option again and keeps the focus on it. While saving the group is marked unavailable but not
 * `disabled`, which would drop the focus.
 */
export function ChoiceGroup<T extends string>({
  labelledBy,
  options,
  value,
  onSave,
  logEvent,
  busy = false,
  hint,
  failedText,
  className,
  children,
}: {
  labelledBy: string;
  options: readonly T[];
  /** The saved option; null while the user has none. */
  value: T | null;
  /** Saves the option; `value` holds it once the promise resolves. */
  onSave: (next: T) => Promise<void>;
  /** Names the change in the log of a failure, e.g. "account: language save". */
  logEvent: string;
  /** The saved option is still being applied. */
  busy?: boolean;
  hint: string;
  failedText: string;
  className: string;
  /** A `RadioGroupItem` with its label for each option. */
  children: ReactNode;
}) {
  const logger = useLogger();
  const hintId = useId();
  const groupRef = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const unavailable = busy || pending !== null;

  useEffect(() => {
    if (failed) focusChecked(groupRef.current);
  }, [failed, value]);

  async function choose(next: T): Promise<void> {
    if (unavailable || next === value) return;

    setPending(next);
    setFailed(false);

    try {
      await onSave(next);
    } catch (cause) {
      logger.error(`${logEvent} failed`, {
        choice: next,
        ...describeApiError(cause),
      });

      setFailed(true);
    } finally {
      setPending(null);
    }
  }

  return (
    <>
      <RadioGroup
        ref={groupRef}
        aria-labelledby={labelledBy}
        aria-describedby={hintId}
        aria-disabled={unavailable || undefined}
        value={pending ?? value}
        onValueChange={(next) => {
          const option = options.find((candidate) => candidate === next);
          if (option !== undefined) void choose(option);
        }}
        className={className}
      >
        {children}
      </RadioGroup>
      {failed ? (
        <p id={hintId} role="alert" className="text-caption text-destructive">
          {failedText}
        </p>
      ) : (
        <p id={hintId} className="text-caption text-muted-foreground">
          {hint}
        </p>
      )}
    </>
  );
}
