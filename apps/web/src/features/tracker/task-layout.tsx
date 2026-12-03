'use client';

import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { TaskPropertiesSkeleton } from './task-properties';
import { SubtasksSkeleton } from './task-subtasks';

/**
 * The task's two columns in the wide column (page-container, Variants): the main one gives way, the side one keeps
 * 288 px; they stack once the column is narrower than 768 px. The markup — and so Tab — goes properties,
 * description, subtasks, conversations, feed at every width (tracker-extras KD-6); in two columns the properties
 * stand on the right above the conversations.
 */
export const TASK_GRID =
  'grid grid-cols-1 gap-6 @3xl:grid-cols-[minmax(0,1fr)_18rem] @3xl:grid-rows-[auto_1fr]';
export const PROPERTIES_PLACE = '@3xl:col-start-2 @3xl:row-start-1';
export const DESCRIPTION_PLACE = '@3xl:col-start-1 @3xl:row-start-1';
export const CONVERSATIONS_PLACE =
  '@3xl:sticky @3xl:top-2 @3xl:col-start-2 @3xl:row-start-2 @3xl:self-start';
export const FEED_PLACE = '@3xl:col-start-1 @3xl:row-start-2';

/**
 * TT-05 – TT-08, TX-07, TX-08 Loading: the properties, the description, three subtask rows, the feed and the
 * conversations as skeletons.
 */
export function TaskSkeleton() {
  return (
    <div aria-busy className={TASK_GRID}>
      <div className={PROPERTIES_PLACE}>
        <TaskPropertiesSkeleton />
      </div>
      <div aria-hidden className={cn('flex flex-col gap-3', DESCRIPTION_PLACE)}>
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-3/5" />
        <SubtasksSkeleton />
        {[0, 1, 2].map((row) => (
          <div key={row} className="mt-3 flex flex-col gap-2">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ))}
      </div>
      <div
        aria-hidden
        className={cn('flex flex-col gap-3', CONVERSATIONS_PLACE)}
      >
        <Skeleton className="h-4 w-20" />
        {[0, 1].map((row) => (
          <div key={row} className="flex flex-col gap-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-3 w-3/4" />
          </div>
        ))}
      </div>
    </div>
  );
}
