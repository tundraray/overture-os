'use client';

import type { Ref } from 'react';

import { Input } from '@overture-os/ui';

type ClearableSearchProps = {
  value: string;
  onChange: (value: string) => void;
  /** The accessible name, also shown as the placeholder. */
  label: string;
  disabled?: boolean;
  className?: string;
  ref?: Ref<HTMLInputElement>;
};

/** A search field that Escape clears; an empty one leaves the key to what is around it. */
export function ClearableSearch({
  value,
  onChange,
  label,
  disabled,
  className,
  ref,
}: ClearableSearchProps) {
  return (
    <Input
      ref={ref}
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && value !== '') {
          event.stopPropagation();
          onChange('');
        }
      }}
      aria-label={label}
      placeholder={label}
      disabled={disabled}
      className={className}
    />
  );
}
