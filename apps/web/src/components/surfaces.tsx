'use client';

import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const paper = 'bg-background border border-border/60 dark:bg-popover';

export const field =
  'bg-foreground/[0.04] forced-colors:border dark:bg-foreground/[0.06]';

export const inkButton =
  'bg-foreground text-background transition-opacity duration-(--duration-fast) hover:opacity-90 forced-colors:border';

export const mono = 'font-mono text-[11px] tracking-tight';

export function ShimmerLabel({
  active = true,
  className,
  ...props
}: ComponentProps<'span'> & { active?: boolean }) {
  return <span className={cn(active && 'shimmer', className)} {...props} />;
}
