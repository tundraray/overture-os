'use client';

import type { ReactNode, Ref } from 'react';
import { useTranslations } from 'next-intl';
import { StateBadge } from '@/components/state-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/**
 * The parts every version history draws the same (design-system version-history.md): the list frame, the Caption
 * line of a version, the "Current" badge and the loading skeleton. A memory record's dialog and a document's views
 * draw their own rows and restore around them.
 */

/** The numbered list of versions, newest first, divided by a 1 px line. */
export function VersionList({
  ref,
  children,
}: {
  ref?: Ref<HTMLOListElement>;
  children: ReactNode;
}) {
  return (
    <ol ref={ref} className="flex flex-col divide-y divide-border">
      {children}
    </ol>
  );
}

/** Part 1, the version line: the kind of change, then who and when. */
export function VersionLine({
  kind,
  who,
  at,
}: {
  kind: string;
  who: string;
  at: string;
}) {
  return (
    <>
      <span className="font-medium text-foreground">{kind}</span>
      <span className="text-muted-foreground">
        {' · '}
        {who}
        {' · '}
        {at}
      </span>
    </>
  );
}

/** Part 2, "Current" on the top version. */
export function CurrentVersionBadge() {
  const t = useTranslations('common.versionHistory');
  return <StateBadge variant="source">{t('current')}</StateBadge>;
}

/** Loading: three version skeletons; screen readers hear `label`. */
export function VersionListSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col">
      {['w-3/4', 'w-1/2', 'w-2/3'].map((width) => (
        <div key={width} className="flex flex-col gap-2 py-3">
          <Skeleton className="h-3 w-40" />
          <Skeleton className={cn('h-4', width)} />
        </div>
      ))}
    </div>
  );
}
