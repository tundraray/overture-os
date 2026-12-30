'use client';

import { ListChecksIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import {
  trackerTaskPath,
  type TrackerTaskSummary,
} from '@overture-os/contracts';

import { ShellLink } from '../../shell-link';
import { Skeleton } from '../../skeleton';
import { cn } from '../../utils';

import { TrackerStatusLabel } from './tracker-status';

const SKELETON_WIDTHS = ['w-3/5', 'w-2/5', 'w-1/2', 'w-3/4', 'w-1/3', 'w-2/3'];

/** The tasks as rows of a title and a status, or the empty state. */
export function TaskList({ tasks }: { tasks: readonly TrackerTaskSummary[] }) {
  const t = useTranslations('tracker.list');
  if (tasks.length === 0) return <EmptyList />;
  return (
    <ul aria-label={t('title')} className="flex flex-col">
      {tasks.map((task) => (
        <li key={task.id} className="border-b border-border">
          <ShellLink
            href={trackerTaskPath(task.id)}
            className="flex min-h-11 items-center gap-2 rounded-md px-1 focus-inset hover:bg-state-hover @3xl:min-h-8 touch:@3xl:min-h-10"
          >
            <span
              title={task.title}
              className="min-w-0 flex-1 truncate text-ui text-foreground"
            >
              {task.title}
            </span>
            <TrackerStatusLabel status={task.status} />
          </ShellLink>
        </li>
      ))}
    </ul>
  );
}

function EmptyList() {
  const t = useTranslations('tracker.list');
  return (
    <div className="flex flex-col items-center gap-1 py-12 text-center">
      <ListChecksIcon
        aria-hidden
        className="mb-2 size-6 text-muted-foreground"
      />
      <p className="text-ui text-foreground">{t('emptyTitle')}</p>
      <p className="text-caption text-muted-foreground">{t('emptyHint')}</p>
    </div>
  );
}

/** Loading: six rows of different widths. */
export function ListSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-2">
      {SKELETON_WIDTHS.map((width) => (
        <Skeleton key={width} aria-hidden className={cn('h-5', width)} />
      ))}
    </div>
  );
}
