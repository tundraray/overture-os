'use client';

import type { ComponentType, ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { TabError } from '@/components/tab-state';
import { logger } from '@/lib/logger';

/** A screen's code did not arrive; only a page reload asks for it again. */
export function ScreenLoadError() {
  const t = useTranslations('shell.panel');
  return (
    <TabError text={t('loadError')} onRetry={() => window.location.reload()} />
  );
}

/**
 * The component a `dynamic()` loader imports, or `Fallback` when its code did not arrive (an old tab after a deploy, a
 * lost network), so the failure stays in the component's place. The `import()` itself stays in the loader: Next reads it.
 */
export async function orOnFailure<P>(
  component: Promise<ComponentType<P>>,
  Fallback: () => ReactNode,
): Promise<ComponentType<P>> {
  try {
    return await component;
  } catch (error) {
    logger.warn('web: code of a screen not loaded', { error });
    return Fallback;
  }
}
