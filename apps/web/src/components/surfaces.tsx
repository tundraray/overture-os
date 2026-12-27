'use client';

import { cn } from '@overture-os/ui';
import type { ComponentProps } from 'react';

export function ShimmerLabel({
  active = true,
  className,
  ...props
}: ComponentProps<'span'> & { active?: boolean }) {
  return <span className={cn(active && 'shimmer', className)} {...props} />;
}
