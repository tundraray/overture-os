'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type {
  TrackerTaskPriority,
  TrackerTaskView,
} from '@overture-os/contracts';
import { ShellLink } from '@/components/shell-link';
import { Skeleton } from '@/components/ui/skeleton';
import { localDate } from '@/i18n/formats';
import { trackerTaskPath } from '@/lib/shell-route';
import { isOverdue } from './overdue';
import { TrackerDueSelect, TrackerPrioritySelect } from './tracker-fields';
import { TrackerLabelsEditor } from './tracker-labels';

/** A field of the task a choice changes at once: the header's status and the properties. */
export type EditedField = 'status' | 'priority' | 'dueDate' | 'labels';

/** The pairs' grid: the label in an 88 px column, the value beside it (UXRD TX-07). */
const PAIRS =
  'grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-x-2 gap-y-1';

/**
 * TX-07, TX-09 "Task properties": a subtask's parent task first, then the priority, the due date and the labels,
 * each changed by a choice at once. `task` already carries the pending edit; the screen saves and announces.
 */
export function TaskProperties({
  task,
  saving,
  savedLabels,
  onPriority,
  onDueDate,
  onAddLabel,
  onRemoveLabel,
}: {
  task: TrackerTaskView;
  /** The fields whose save is running. */
  saving: ReadonlySet<EditedField>;
  /** The labels the server has: a shown label outside them is still being saved. */
  savedLabels: readonly string[];
  onPriority: (priority: TrackerTaskPriority) => void;
  onDueDate: (dueDate: string | null) => void;
  onAddLabel: (label: string) => Promise<boolean>;
  onRemoveLabel: (label: string) => void;
}) {
  const t = useTranslations('tracker.properties');
  const savingLabels = new Set(
    saving.has('labels')
      ? task.labels.filter((label) => !savedLabels.includes(label))
      : [],
  );
  return (
    <section aria-label={t('title')}>
      <dl className={PAIRS}>
        {task.parent !== null && (
          <Pair label={t('parent')}>
            <ShellLink
              href={trackerTaskPath(task.parent.id)}
              title={task.parent.title}
              className="block truncate rounded-sm px-2 py-1.5 text-sm leading-5 text-foreground underline-offset-2 hover:underline focus-inset"
            >
              {task.parent.title}
            </ShellLink>
          </Pair>
        )}
        <Pair label={t('priority')}>
          <TrackerPrioritySelect
            priority={task.priority}
            saving={saving.has('priority')}
            onSelect={onPriority}
          />
        </Pair>
        <Pair label={t('due')}>
          <TrackerDueSelect
            dueDate={task.dueDate}
            overdue={isOverdue(task, localDate(new Date()))}
            saving={saving.has('dueDate')}
            onSave={onDueDate}
          />
        </Pair>
        <Pair label={t('labels')}>
          <div className="py-1">
            <TrackerLabelsEditor
              labels={task.labels}
              saving={savingLabels}
              onAdd={onAddLabel}
              onRemove={onRemoveLabel}
            />
          </div>
        </Pair>
      </dl>
    </section>
  );
}

/** A caption label and its value; the label lines up with the 32 px controls beside it. */
function Pair({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="flex min-h-8 items-center text-xs leading-4 text-muted-foreground">
        {label}
      </dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

/** TX-07 Loading: the priority, due date and labels pairs as skeletons. */
export function TaskPropertiesSkeleton() {
  return (
    <div aria-hidden className={PAIRS}>
      {[0, 1, 2].map((row) => (
        <div key={row} className="col-span-2 grid grid-cols-subgrid">
          <Skeleton className="my-2 h-4 w-16" />
          <Skeleton className="my-2 h-4 w-28" />
        </div>
      ))}
    </div>
  );
}
