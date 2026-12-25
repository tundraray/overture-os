'use client';

import { useEffect, useRef, type Ref } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { NO_PASSWORD_MANAGER, RevealInput } from '@/components/password-field';
import { StateBadge } from '@/components/state-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { CAPTION } from './admin-form';

export type SecretFieldProps = {
  id: string;
  label: string;
  /** Whether the platform holds a value (`options.clientSecretSet`, `sharedTokenSet`); the value itself never comes back. */
  isSet: boolean;
  /** The typed replacement; `undefined` while there is none, so the secret stays out of the request body. */
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  error: string | undefined;
  /** The held secret's last four characters as the server reports them (`apiKeyLast4`), shown after "Set". */
  lastFour?: string | null;
  /** The hint under the field, read as its description. */
  hint?: string;
};

/**
 * The only place that decides whether a body carries the key: only a typed, non-empty value. An empty replacement
 * means the key did not change; a form never asks to remove the key.
 */
export const typedKey = (apiKey: string | undefined): { apiKey?: string } =>
  apiKey === undefined || apiKey === '' ? {} : { apiKey };

type FocusTarget = 'input' | 'replace';

/**
 * design-system secret-field: a secret can only be set or replaced. A held secret shows "Set" and
 * "Replace"; the replacement exists only in the form's state until it is sent (Invariant 3).
 */
export function SecretField({
  id,
  label,
  isSet,
  value,
  onChange,
  error,
  lastFour,
  hint,
}: SecretFieldProps) {
  const t = useTranslations('admin.secret');
  const labelId = `${id}-label`;
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  // Never more than four characters, whatever the caller passes.
  const tail =
    lastFour === undefined || lastFour === null || lastFour === ''
      ? null
      : lastFour.slice(-4);
  const describedBy = [
    hint !== undefined ? hintId : null,
    error !== undefined ? errorId : null,
  ]
    .filter((part) => part !== null)
    .join(' ');
  const hintText =
    hint === undefined ? null : (
      <FieldDescription
        id={hintId}
        className={cn(CAPTION, 'text-muted-foreground')}
      >
        {hint}
      </FieldDescription>
    );
  /** Where focus goes once the next commit has rendered it: the field after "Replace", "Replace" after the cancel. */
  const pendingFocus = useRef<FocusTarget | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLButtonElement>(null);
  const replacing = value !== undefined;

  useEffect(() => {
    if (pendingFocus.current === 'input') inputRef.current?.focus();
    if (pendingFocus.current === 'replace') replaceRef.current?.focus();
    pendingFocus.current = null;
  });

  if (isSet && !replacing) {
    const badge = <StateBadge state="neutral">{t('set')}</StateBadge>;
    return (
      <Field
        role="group"
        aria-labelledby={labelId}
        aria-describedby={hint !== undefined ? hintId : undefined}
        className="gap-1.5"
      >
        <div id={labelId} className="text-ui font-medium text-foreground">
          {label}
        </div>
        <div className="flex items-center justify-between gap-2">
          {tail === null ? (
            badge
          ) : (
            <span className="flex items-center gap-2">
              {badge}
              <span
                aria-hidden
                className="font-mono text-mono text-muted-foreground"
              >
                …{tail}
              </span>
              <span className="sr-only">{t('endsWith', { tail })}</span>
            </span>
          )}
          <Button
            ref={replaceRef}
            type="button"
            variant="outline"
            size="sm"
            aria-label={t('replaceLabel', { label })}
            onClick={() => {
              pendingFocus.current = 'input';
              onChange('');
            }}
          >
            {t('replace')}
          </Button>
        </div>
        {hintText}
      </Field>
    );
  }

  return (
    <Field data-invalid={error !== undefined} className="gap-1.5">
      <FieldLabel htmlFor={id} className="text-ui font-medium text-foreground">
        {label}
      </FieldLabel>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          {/* Mounted with the replacement, so a new "Replace" starts hidden again. */}
          <RevealInput
            {...NO_PASSWORD_MANAGER}
            ref={inputRef}
            id={id}
            name={id}
            autoComplete="new-password"
            spellCheck={false}
            // "New value" names a replacement; a field with nothing held yet takes a first value.
            placeholder={isSet ? t('placeholder') : undefined}
            className="font-mono text-mono"
            showLabel={t('show')}
            value={value ?? ''}
            aria-invalid={error !== undefined}
            aria-describedby={describedBy === '' ? undefined : describedBy}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
        {isSet && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              pendingFocus.current = 'replace';
              onChange(undefined);
            }}
          >
            {t('cancelReplace')}
          </Button>
        )}
      </div>
      {hintText}
      <FieldError id={errorId} className={CAPTION}>
        {error}
      </FieldError>
    </Field>
  );
}

export type TokenFieldProps = {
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
    <Field data-invalid={error !== undefined} className="gap-1.5">
      <FieldLabel htmlFor={id} className="text-ui font-medium text-foreground">
        {label}
      </FieldLabel>
      <Input
        {...NO_PASSWORD_MANAGER}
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
      <FieldDescription
        id={hintId}
        className={cn(CAPTION, 'text-muted-foreground')}
      >
        {hint}
      </FieldDescription>
      <FieldError id={errorId} className={CAPTION}>
        {error}
      </FieldError>
    </Field>
  );
}
