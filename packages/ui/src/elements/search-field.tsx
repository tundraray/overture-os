'use client';

import { SearchIcon, XIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslations } from 'use-intl';

import { Button } from './button';
import { Input } from './input';

/** The search of a screen's list; Esc and «✕» empty it. */
export function SearchField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('shell.search');
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div role="search" className="relative">
      <SearchIcon
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-subtle-foreground"
      />
      <Input
        ref={inputRef}
        type="search"
        value={value}
        aria-label={label}
        placeholder={label}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || value === '') return;

          event.preventDefault();
          onChange('');
        }}
        className="pr-9 pl-8 [&::-webkit-search-cancel-button]:appearance-none"
      />
      {value !== '' && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('clear')}
          className="absolute top-1/2 right-1 size-7 -translate-y-1/2"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
        >
          <XIcon aria-hidden />
        </Button>
      )}
    </div>
  );
}
