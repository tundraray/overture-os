'use client';

import { useId } from 'react';
import { useTranslations } from 'use-intl';

import { Input } from './input';

/**
 * A 24-hour `HH:MM` typed as text: a native time field follows the browser's locale (AM/PM), not the interface's. The
 * caller reads what was typed. `errorId` — the error line that names this field; absent while it has none.
 */
export function TimeInput({
  id,
  value,
  onChange,
  errorId,
}: {
  id: string;
  value: string;
  onChange: (time: string) => void;
  errorId: string | undefined;
}) {
  const t = useTranslations('tracker.rule');
  return (
    <Input
      id={id}
      inputMode="numeric"
      autoComplete="off"
      maxLength={5}
      placeholder={t('timePlaceholder')}
      className="w-20 text-ui tabular-nums"
      value={value}
      aria-invalid={errorId !== undefined}
      aria-describedby={errorId}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export type OnceFieldsProps = {
  value: { date: string; time: string };
  onChange: (once: { date: string; time: string }) => void;
  /** `past` marks both fields, `time` only «Time»; the caller shows the text in the line `errorId`. */
  error: 'past' | 'time' | null;
  errorId: string;
};

/**
 * «Date» and «Time» of the kind «Once» in one row: a task's time and the dialog «Send later» take the same
 * fields. An emptied date keeps the last value: the moment always has one.
 */
export function OnceFields({
  value,
  onChange,
  error,
  errorId,
}: OnceFieldsProps) {
  const t = useTranslations('tracker.rule');
  const id = useId();
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
      <span className="flex flex-col gap-1">
        <label
          htmlFor={`${id}-date`}
          className="text-caption text-muted-foreground"
        >
          {t('date')}
        </label>
        <Input
          id={`${id}-date`}
          type="date"
          className="w-40 text-ui"
          value={value.date}
          aria-invalid={error === 'past'}
          aria-describedby={error === 'past' ? errorId : undefined}
          onChange={(event) => {
            const date = event.target.value;
            if (date !== '') onChange({ ...value, date });
          }}
        />
      </span>
      <span className="flex flex-col gap-1">
        <label
          htmlFor={`${id}-time`}
          className="text-caption text-muted-foreground"
        >
          {t('time')}
        </label>
        <TimeInput
          id={`${id}-time`}
          value={value.time}
          onChange={(time) => onChange({ ...value, time })}
          errorId={error === null ? undefined : errorId}
        />
      </span>
    </div>
  );
}
