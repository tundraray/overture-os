'use client';

import { CircleX, Info } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

export function FormError({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const focusedText = useRef<string | null>(null);

  useEffect(() => {
    const text = ref.current?.textContent ?? null;
    if (text === focusedText.current) return;

    focusedText.current = text;
    ref.current?.focus();
  });

  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="flex items-start gap-2 rounded-md border border-destructive-border bg-destructive-subtle px-3 py-2 text-ui text-foreground outline-none"
    >
      <CircleX
        className="mt-0.5 size-4 shrink-0 text-destructive"
        aria-hidden
      />
      <p>{children}</p>
    </div>
  );
}

export function FormNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-caption text-muted-foreground">
      <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      {children}
    </p>
  );
}
