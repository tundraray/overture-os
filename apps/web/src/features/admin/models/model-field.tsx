'use client';

import type { ReactNode } from 'react';

import {
  CAPTION,
  cn,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FormWarning,
  ModelFieldList,
  type ModelListRow,
  type ModelListState,
} from '@overture-os/ui';

type ModelFieldProps = {
  id: string;
  label: string;
  /** `null` — nothing chosen. */
  value: string | null;
  rows: readonly ModelListRow[];
  /** The row above the models that stands for no model; `null` — the field has none. */
  pinned: { label: string } | null;
  onChange: (value: string | null) => void;
  state: ModelListState;
  onRetry?: () => void;
  error: string | undefined;
  hint?: string;
  /** The consequence of the choice, under the field; it does not block saving. */
  warning?: ReactNode;
  disabled: boolean;
};

/** A model field of a form: label, `ModelFieldList`, hint, warning, field error. */
export function ModelField({
  id,
  label,
  value,
  rows,
  pinned,
  onChange,
  state,
  onRetry,
  error,
  hint,
  warning,
  disabled,
}: ModelFieldProps) {
  const hintId = `${id}-hint`;
  const warningId = `${id}-warning`;
  const errorId = `${id}-error`;

  const describedBy = [
    hint === undefined ? null : hintId,
    warning === undefined ? null : warningId,
    error === undefined ? null : errorId,
  ]
    .filter((part) => part !== null)
    .join(' ');

  return (
    <Field data-invalid={error !== undefined} className="gap-2">
      <FieldLabel htmlFor={id} className="font-medium text-foreground">
        {label}
      </FieldLabel>
      <ModelFieldList
        id={id}
        rows={rows}
        selected={value}
        pinned={pinned}
        onSelect={onChange}
        state={state}
        onRetry={onRetry}
        disabled={disabled}
        invalid={error !== undefined}
        describedBy={describedBy === '' ? undefined : describedBy}
      />
      {hint !== undefined && (
        <FieldDescription
          id={hintId}
          className={cn(CAPTION, '-mt-1 text-muted-foreground')}
        >
          {hint}
        </FieldDescription>
      )}
      {warning !== undefined && (
        <div id={warningId}>
          <FormWarning>{warning}</FormWarning>
        </div>
      )}
      <FieldError id={errorId} className={cn(CAPTION, '-mt-1')}>
        {error}
      </FieldError>
    </Field>
  );
}
