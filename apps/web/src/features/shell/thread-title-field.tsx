'use client';

import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';

/** Server limit for a thread title (FR-15): input past it is not accepted. */
const MAX_TITLE_LENGTH = 200;

export type ThreadTitleFieldProps = {
  /** The field's accessible name: what is being renamed. */
  label: string;
  /** The title shown in the row; the field opens with it selected. */
  initialTitle: string;
  /** A trimmed, non-empty title that differs from `initialTitle`. */
  onSave: (title: string) => void;
  /** Esc, or leaving the field with nothing to save. */
  onCancel: () => void;
  /** The error of an empty value; a conversation title's by default. */
  requiredText?: string;
  /**
   * The field names something not created yet (a new section, history-group.md): Enter saves `initialTitle` as is,
   * and leaving the field creates nothing.
   */
  creating?: boolean;
};

/**
 * SB-08: in-place rename field. Enter saves the trimmed title, Esc cancels, leaving the field saves when the
 * value is valid and changed. An empty value on Enter keeps the field open with "Enter a title" (AC-05.3).
 */
export function ThreadTitleField({
  label,
  initialTitle,
  onSave,
  onCancel,
  requiredText,
  creating = false,
}: ThreadTitleFieldProps) {
  const t = useTranslations('shell.thread');
  const errorId = useId();
  const [value, setValue] = useState(initialTitle);
  const [invalid, setInvalid] = useState(false);
  // Enter/Esc close the field; the blur that follows the unmount must not finish it a second time.
  const finished = useRef(false);

  const finish = (title: string | null): void => {
    if (finished.current) return;
    finished.current = true;
    if (title === null || (title === initialTitle && !creating)) onCancel();
    else onSave(title);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      // Esc belongs to the field: the drawer around the list must stay open.
      event.preventDefault();
      event.stopPropagation();
      finish(null);
      return;
    }
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const title = value.trim();
    if (title === '') {
      setInvalid(true);
      return;
    }
    finish(title);
  };

  const onBlur = (): void => {
    const title = value.trim();
    finish(title === '' || creating ? null : title);
  };

  return (
    <div data-shortcuts-blocked="" className="flex flex-col gap-1 py-0.5">
      <Input
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        maxLength={MAX_TITLE_LENGTH}
        value={value}
        autoFocus
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          setValue(event.target.value);
          if (event.target.value.trim() !== '') setInvalid(false);
        }}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        className="bg-background h-8 touch:h-10"
      />
      {invalid && (
        <p id={errorId} className="text-destructive px-0.5 text-xs">
          {requiredText ?? t('titleRequired')}
        </p>
      )}
    </div>
  );
}
