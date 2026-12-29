'use client';

import { lazyScreen, ScreenLoadError } from '../../lazy-screen';
import { TabLoading } from '../../tab-state';

/** The app renderer is its own chunk, loaded with the first app a page shows. */
export const LazyAppView = lazyScreen(
  () => import('./app-view').then((m) => m.AppView),
  { Loading: () => <TabLoading />, Fallback: ScreenLoadError },
);
