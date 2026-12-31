'use client';

import {
  lazy,
  Suspense,
  useEffect,
  type ComponentType,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';

import { useLogger } from './app-platform';
import { PageContainer } from './page-container';
import { TabError } from './panel-read';
import { TabLoading } from './tab-state';

/** A screen's code did not arrive; only a page reload asks for it again. */
export function ScreenLoadError() {
  const t = useTranslations('shell.panel');
  return (
    <TabError text={t('loadError')} onRetry={() => window.location.reload()} />
  );
}

export const WidePageLoading = () => (
  <PageContainer variant="wide">
    <TabLoading />
  </PageContainer>
);
export const NarrowPageLoading = () => (
  <PageContainer variant="narrow">
    <TabLoading />
  </PageContainer>
);
export const PageLoadError = () => (
  <PageContainer variant="wide">
    <ScreenLoadError />
  </PageContainer>
);

/**
 * The component a loader imports, or `Fallback` when its code did not arrive (an old tab after a deploy, a
 * lost network), so the failure stays in the component's place. */
export async function orOnFailure<P>(
  component: Promise<ComponentType<P>>,
  Fallback: () => ReactNode,
): Promise<ComponentType<P>> {
  try {
    return await component;
  } catch (error) {
    return function ScreenNotLoaded() {
      const logger = useLogger();

      useEffect(() => {
        logger.warn('web: code of a screen not loaded', { error });
      }, [logger]);

      return <Fallback />;
    };
  }
}

/** A component whose code loads on its first render: `Loading` waits in its place, `Fallback` stands there after a failure. */
export function lazyScreen<P extends object>(
  load: () => Promise<ComponentType<P>>,
  { Loading, Fallback }: Record<'Loading' | 'Fallback', () => ReactNode>,
): ComponentType<P> {
  const Screen = lazy(async () => ({
    default: await orOnFailure(load(), Fallback),
  }));

  return function LazyScreen(props) {
    return (
      <Suspense fallback={<Loading />}>
        <Screen {...props} />
      </Suspense>
    );
  };
}
