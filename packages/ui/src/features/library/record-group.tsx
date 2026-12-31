'use client';

import { useId, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { CardGrid, RecordCardSkeleton } from './record-card';

/** Cards of a group skeleton. */
const SKELETON_CARDS = [0, 1, 2] as const;

/** A group of a record list: the heading "{title} · {count}" with an action at its right, then its cards or its empty line. */
export function RecordGroup({
  title,
  count,
  action,
  children,
}: {
  title: string;
  count: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations('library');
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h2
          id={headingId}
          // Takes focus when the last card of the group is deleted.
          tabIndex={-1}
          className="text-muted-foreground text-caption font-medium outline-none"
        >
          {t('screen.groupCount', { title, count })}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A record list while it loads: the group headings and three skeleton cards in each; a screen reader hears `label`. */
export function LoadingGroups({
  label,
  titles,
}: {
  label: string;
  titles: readonly string[];
}) {
  return (
    <>
      <p role="status" className="sr-only">
        {label}
      </p>
      {titles.map((title) => (
        <section key={title} aria-hidden className="flex flex-col gap-1">
          <h2 className="text-muted-foreground text-caption font-medium">
            {title}
          </h2>
          <CardGrid>
            {SKELETON_CARDS.map((card) => (
              <RecordCardSkeleton key={card} />
            ))}
          </CardGrid>
        </section>
      ))}
    </>
  );
}
