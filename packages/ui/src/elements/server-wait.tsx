'use client';

import { CloudOff, LoaderCircle } from 'lucide-react';
import type { KeyboardEvent, ReactNode, SyntheticEvent } from 'react';
import { useTranslations } from 'use-intl';

import { cn } from '../lib';

const stop = (event: SyntheticEvent): void => {
  event.preventDefault();
  event.stopPropagation();
};

const stopKey = (event: KeyboardEvent): void => {
  if (event.key !== 'Tab') stop(event);
};

/**
 * Controls that wait for the server: dimmed and read as disabled, they answer neither the pointer nor the keys. Focus may
 * still pass through them, so it stays where it was.
 */
export function Muted({
  muted,
  children,
}: {
  muted: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role={muted ? 'group' : undefined}
      aria-disabled={muted || undefined}
      onClickCapture={muted ? stop : undefined}
      onKeyDownCapture={muted ? stopKey : undefined}
      className={cn(
        'contents',
        muted && '*:pointer-events-none *:opacity-50 *:select-none',
      )}
    >
      {children}
    </div>
  );
}

/** The spinner with what is waited for, in place of a screen. */
export function WaitLine({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="text-muted-foreground flex items-center gap-2 text-body"
    >
      <LoaderCircle
        aria-hidden
        className="size-4 animate-spin motion-reduce:animate-none"
      />
      {children}
    </p>
  );
}

/** The line in place of what does not work until the server is back. */
export function ServerWait() {
  return <WaitLine>{useTranslations('shell')('connectionLost')}</WaitLine>;
}

/**
 * A 32 px strip: the connection with the server is lost. It appears and leaves without animation and announces nothing
 * itself — `LiveStore` speaks through the `Announcer`.
 */
export function ConnectionStrip({ className }: { className?: string }) {
  const t = useTranslations('shell');
  return (
    <div
      className={cn(
        'bg-muted text-foreground flex h-8 w-full shrink-0 items-center gap-2 px-4 text-ui',
        className,
      )}
    >
      <CloudOff aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 truncate">{t('connectionLost')}</span>
    </div>
  );
}
