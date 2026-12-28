'use client';
import { TabState as SharedTabState } from '@overture-os/ui';
import type { ComponentProps } from 'react';
import { isNotFound } from '@/lib/admin-errors';
export {
  TabClosed,
  TabLoading,
  TabError,
  type GoneItem,
} from '@overture-os/ui';

export function TabState<T>(
  props: Omit<ComponentProps<typeof SharedTabState<T>>, 'isNotFound'>,
) {
  return <SharedTabState {...props} isNotFound={isNotFound} />;
}
export { TabReloadError } from '@overture-os/ui';
