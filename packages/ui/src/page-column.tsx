'use client';

import { useState, type UIEvent } from 'react';

import { cn } from './utils';

const COLUMN_WIDTH = {
  narrow: 'max-w-(--column-narrow)',
  wide: 'max-w-(--column-wide)',
  full: 'max-w-none',
};

export type PageVariant = keyof typeof COLUMN_WIDTH;

/** The feed and other pages share the same centre line and responsive gutters. */
export function pageColumn(variant: PageVariant): string {
  return cn('mx-auto w-full px-(--column-gutter)', COLUMN_WIDTH[variant]);
}

export function useScrolled() {
  const [scrolled, setScrolled] = useState(false);
  return {
    scrolled,
    onScroll: (event: UIEvent<HTMLElement>) =>
      setScrolled(event.currentTarget.scrollTop > 0),
  };
}

/** On narrow screens the header draws its own line over the page. */
export function PageFade({ visible }: { visible: boolean }) {
  return (
    <div
      aria-hidden
      data-visible={visible ? '' : undefined}
      className="from-background pointer-events-none absolute inset-x-0 top-0 z-10 h-6 bg-linear-to-b to-transparent opacity-0 transition-opacity duration-(--duration-fast) data-visible:opacity-100 max-md:hidden"
    />
  );
}
