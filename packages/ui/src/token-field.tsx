'use client';

import type { Ref } from 'react';

import { Input } from './input';

type TokenFieldProps = {
  id: string;
  /** The visible label. */
  label: string;
  /** The accessible name when it says more than the label (“Personal token {server}”); it contains the label. */
  name?: string;
  hint: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
  /** Enter sends the block the field stands in — the row's form or the card — never the conversation. */
  onEnter?: () => void;
  inputRef?: Ref<HTMLInputElement>;
};

/**
 * design-system secret-field, variant «Token»: a user's own token, pasted and never shown — no reveal, no
 * badge; the block it stands in sends it and empties it at that moment (KD-14).
 */
export function TokenField({
  id,
  label,
  name,
  hint,
  placeholder,
  value,
  onChange,
  error,
  disabled,
  onEnter,
  inputRef,
}: TokenFieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div data-invalid={error !== undefined} className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-ui font-medium text-foreground">
        {label}
      </label>
      <Input
        data-1p-ignore=""
        data-lpignore="true"
        data-bwignore=""
        ref={inputRef}
        id={id}
        name={id}
        type="password"
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        className="font-mono text-mono"
        aria-label={name}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? hintId : `${hintId} ${errorId}`}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || onEnter === undefined) return;
          event.preventDefault();
          onEnter();
        }}
      />
      <p id={hintId} className="text-caption text-muted-foreground">
        {hint}
      </p>
      {error && (
        <p role="alert" id={errorId} className="text-caption text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
