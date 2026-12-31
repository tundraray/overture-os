'use client';

import { FileX } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { Button } from './button';
import { TabError, useSkeletonDelay } from './panel-read';
import { Skeleton } from './skeleton';
import type { Resource } from './use-resource';

const SKELETON_ROWS = ['w-11/12', 'w-2/3', 'w-5/6', 'w-1/2', 'w-3/4', 'w-2/5'];

/** What «Больше нет» names. */
export type GoneItem =
  'document' | 'task' | 'app' | 'agent' | 'conversation' | 'other';

/**
 * The states of every item tab: loading, «no longer exists» with "Close tab" — a 404 or `null` where the key points —
 * and an error with "Try again", which reads the item again; `children` draws the item once it is read.
 */
export function TabState<T>({
  resource,
  gone,
  isNotFound,
  onClose,
  children,
}: {
  resource: Resource<T | null>;
  gone: GoneItem;
  isNotFound: (error: unknown) => boolean;
  onClose: () => void;
  children: (item: T) => ReactNode;
}) {
  const t = useTranslations('shell.panel');
  const { status, data, error, reload } = resource;
  if (status === 'loading' && data === undefined) return <TabLoading />;

  const missing =
    (status === 'ready' && data === null) ||
    (status === 'error' && isNotFound(error));

  if (missing) {
    return <TabClosed text={t('gone', { item: gone })} onClose={onClose} />;
  }
  if (data === undefined || data === null) {
    return <TabError text={t('loadError')} onRetry={reload} />;
  }

  return children(data);
}

/**
 * A tab that has nothing to show and only closes: `text` and "Close tab" in the middle of the body — an item that no
 * longer exists, a file that did not open.
 */
export function TabClosed({
  text,
  onClose,
  children,
}: {
  text: string;
  onClose: () => void;
  /** One more action beside "Close tab". */
  children?: ReactNode;
}) {
  const t = useTranslations('shell.panel');
  return (
    <div
      role="status"
      className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center"
    >
      <FileX aria-hidden className="text-muted-foreground size-6" />
      <p className="text-foreground text-ui">{text}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="outline" size="sm" onClick={onClose}>
          {t('closeTab')}
        </Button>
        {children}
      </div>
    </div>
  );
}

/** One line above kept content: reading it again failed, so what is shown may be out of date. */
export function TabReloadError({
  text,
  onRetry,
}: {
  /** What failed to load; the general text by default. */
  text?: string;
  onRetry: () => void;
}) {
  const t = useTranslations('shell.panel');
  return (
    <div role="status" className="flex items-center justify-between gap-3">
      <p className="text-foreground text-ui">{text ?? t('loadError')}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  );
}

/**
 * The heading and six rows after 150 ms; a screen reader hears `label` (the general loading text by default) at once.
 */
export function TabLoading({ label }: { label?: string }) {
  const t = useTranslations('shell.panel');
  const late = useSkeletonDelay();
  return (
    <div role="status" aria-busy className="flex flex-col gap-3">
      <span className="sr-only">{label ?? t('loading')}</span>
      {late && (
        <>
          <Skeleton aria-hidden className="h-5 w-1/2" />
          {SKELETON_ROWS.map((width) => (
            <Skeleton aria-hidden key={width} className={`h-4 ${width}`} />
          ))}
        </>
      )}
    </div>
  );
}
