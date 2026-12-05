'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ListChecksIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import { useStore } from 'zustand';
import {
  TrackerLabelSchema,
  TrackerTaskSortSchema,
  type TrackerTaskSort,
} from '@overture-os/contracts';
import { LoadError } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { Segments } from '@/components/segments';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useShellServices } from '@/features/shell/shell-actions';
import { useReloadOnAnyChange } from '@/features/shell/use-reload-on-any-change';
import { useResource } from '@/hooks/use-resource';
import { focusShellTarget } from '@/lib/focus';
import { logger } from '@/lib/logger';
import { TRACKER_LABEL_PARAM } from '@/lib/shell-route';
import { trackerApi } from '@/features/tracker/tracker-api';
import { cn } from '@/lib/utils';
import { TRACKER_STATUSES, TrackerStatusGlyph } from './tracker-status';
import { PageContainer } from '@/components/page-container';
import { BoardSkeleton, TaskBoard } from './task-board';
import { EmptyList, ListSkeleton, TaskList, type Filter } from './task-list';
import { NewTaskField } from './new-task-field';
import { TrackerLabelFilter } from './tracker-labels';

/** TX-01: the view of «Задачи», the one choice that outlives a reload (KD-2). */
const ViewSchema = z.enum(['list', 'board']);
type View = z.infer<typeof ViewSchema>;

/** The employee's own key (DD «Вид в браузере»): another employee in this browser does not read it. */
const viewStorageKey = (userId: string): string => `aos_tracker_view:${userId}`;

/** The employee's saved view; a missing key or another value reads as the list. */
function readView(userId: string): View {
  let saved: string | null;
  try {
    saved = window.localStorage.getItem(viewStorageKey(userId));
  } catch (error) {
    logger.warn('tracker: view unreadable', { userId, error: String(error) });
    return 'list';
  }
  if (saved === null) return 'list';
  const view = ViewSchema.safeParse(saved);
  if (view.success) return view.data;
  logger.warn('tracker: saved view refused', { userId });
  return 'list';
}

function writeView(userId: string, view: View): void {
  try {
    window.localStorage.setItem(viewStorageKey(userId), view);
  } catch (error) {
    // A full or blocked storage: the view holds for this visit.
    logger.warn('tracker: view not saved', { userId, error: String(error) });
  }
}

/**
 * KD-2, TX-03: the label a link put into the address, taken off it so that a reload shows "Tasks" without it. A text
 * the label schema refuses would only be refused by the server: it is dropped with a warning.
 */
function takeLabelParam(): string | null {
  const url = new URL(window.location.href);
  const param = url.searchParams.get(TRACKER_LABEL_PARAM);
  if (param === null) return null;
  url.searchParams.delete(TRACKER_LABEL_PARAM);
  // `null`, not the current state: Next's router takes an outside replace into its own address only without its marker.
  window.history.replaceState(
    null,
    '',
    `${url.pathname}${url.search}${url.hash}`,
  );
  const label = TrackerLabelSchema.safeParse(param);
  if (label.success) return label.data;
  logger.warn('tracker: label param refused', { length: param.length });
  return null;
}

/**
 * TT-02 – TT-04, TX-01 – TX-06 "Tasks". The label is taken off the address and the employee's view read before the
 * list is first read (KD-2): the screen waits for the label one layout effect, before the first paint, and for the
 * employee until they are known.
 */
export function TasksScreen() {
  const { currentUser } = useShellServices();
  const userId = useStore(currentUser, (state) => state.user?.id ?? null);
  // `undefined` until taken; a second run of the effect would find the address already clean.
  const [label, setLabel] = useState<string | null | undefined>(undefined);
  const taken = useRef(false);
  useLayoutEffect(() => {
    if (taken.current) return;
    taken.current = true;
    setLabel(takeLabelParam());
  }, []);
  return label === undefined || userId === null ? null : (
    <TaskLists key={userId} userId={userId} initialLabel={label} />
  );
}

/**
 * The employee's tasks as a list — the open ones by group or one status alone — or as a board of every status, with
 * a label and an order. The view is saved for the employee; the other choices live while the page is open (UXRD
 * KD-3). Each one the view reads is a part of the read's key, so a change shows Loading (KD-1). Read on open, after
 * a new task or a move and on any conversation's state, row or deletion: an agent's report changes a task through
 * its conversation. The groups and the columns keep the server's order.
 */
function TaskLists({
  userId,
  initialLabel,
}: {
  userId: string;
  initialLabel: string | null;
}) {
  const t = useTranslations('tracker');
  const [view, setView] = useState<View>(() => readView(userId));
  const [filter, setFilter] = useState<Filter>('open');
  const [sort, setSort] = useState<TrackerTaskSort>('updated');
  const [label, setLabel] = useState(initialLabel);
  const newTaskRef = useRef<HTMLInputElement>(null);
  // The board has no status filter: it reads every status (DC-2, AC-08.5).
  const status =
    view === 'board' ? 'all' : filter === 'open' ? undefined : filter;
  const list = useResource(
    () => trackerApi.list({ status, label: label ?? undefined, sort }),
    `tracker:${JSON.stringify([status ?? 'open', sort, label])}`,
    'tracker',
  );
  useReloadOnAnyChange(list.reload);

  // UXRD, focus order: after the move to the page, and after a task was deleted, focus lands on its h1.
  useEffect(() => {
    focusShellTarget('page-title');
  }, []);

  /** TX-03: the filter goes, and focus lands on "New task". */
  const clearLabel = (): void => {
    setLabel(null);
    newTaskRef.current?.focus();
  };

  const changeView = (next: View): void => {
    setView(next);
    writeView(userId, next);
  };

  /**
   * DC-W1, TX-03, TX-05: a new task shows in "To do" — of "Open" in the list, its column on the board; another
   * filter of the list or a label (a new task has none) is dropped, and the new key reads with it.
   */
  const onCreated = (): void => {
    if ((view === 'board' || filter === 'open') && label === null)
      list.reload();
    if (view === 'list') setFilter('open');
    setLabel(null);
  };

  return (
    <PageContainer variant={view === 'board' ? 'full' : 'wide'}>
      <PageHeader title={t('list.title')}>
        <ViewSegments value={view} onChange={changeView} />
        {/*
         * Below 768 px the selects are items of the header's actions line; from 768 px they stand beside the title,
         * and when the sidebar leaves too little room the order goes under the filter, so neither value is cut short.
         */}
        <div className="flex min-w-0 gap-2 max-md:contents md:flex-wrap md:justify-end">
          {view === 'list' && (
            <FilterSelect value={filter} onChange={setFilter} />
          )}
          <SortSelect value={sort} onChange={setSort} />
        </div>
      </PageHeader>
      <div className={cn('flex flex-col gap-4', view === 'board' && 'flex-1')}>
        {label !== null && (
          <TrackerLabelFilter label={label} onClear={clearLabel} />
        )}
        <NewTaskField inputRef={newTaskRef} onCreated={onCreated} />
        {list.status === 'error' ? (
          <LoadError message={t('list.loadFailed')} onRetry={list.reload} />
        ) : list.data === undefined ? (
          view === 'board' ? (
            <BoardSkeleton />
          ) : (
            <ListSkeleton />
          )
        ) : list.data.tasks.length === 0 && label !== null ? (
          <EmptyList title={t('list.emptyLabel', { label })}>
            <Button variant="outline" size="sm" onClick={clearLabel}>
              {t('list.clearLabel')}
            </Button>
          </EmptyList>
        ) : view === 'board' ? (
          <TaskBoard tasks={list.data.tasks} onMoved={list.reload} />
        ) : (
          <TaskList filter={filter} tasks={list.data.tasks} />
        )}
      </div>
    </PageContainer>
  );
}

/**
 * Below 768 px the filter and the order share the line under the title (UXRD, Responsive Behavior); from 768 px each
 * stands at its width and narrows, its value cut short, only when even a line of its own is too narrow for it.
 */
const HEADER_SELECT = 'min-w-0 flex-1 md:flex-initial';

/** TX-01, MC-1: "List · Board"; below 640 px the segments take the header's line of their own. */
function ViewSegments({
  value,
  onChange,
}: {
  value: View;
  onChange: (view: View) => void;
}) {
  const t = useTranslations('tracker.view');
  return (
    <Segments
      aria-label={t('label')}
      items={ViewSchema.options.map((view) => ({
        value: view,
        label: t(view),
      }))}
      value={value}
      onChange={onChange}
      className="flex shrink-0 gap-1 max-sm:basis-full"
      segmentClassName="max-sm:flex-1"
    />
  );
}

/** TT-02: "Show" — "Open", then the six statuses with their icons. */
function FilterSelect({
  value,
  onChange,
}: {
  value: Filter;
  onChange: (filter: Filter) => void;
}) {
  const t = useTranslations('tracker');
  const items: { value: Filter; label: string }[] = [
    { value: 'open', label: t('list.open') },
    ...TRACKER_STATUSES.map((status) => ({
      value: status,
      label: t(`status.${status}`),
    })),
  ];
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const picked = items.find((item) => item.value === next);
        if (picked !== undefined) onChange(picked.value);
      }}
      items={items}
    >
      <SelectTrigger
        size="sm"
        aria-label={t('list.filter')}
        className={cn(HEADER_SELECT, 'md:w-48')}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.value === 'open' ? (
              <ListChecksIcon aria-hidden className="text-muted-foreground" />
            ) : (
              <TrackerStatusGlyph status={item.value} />
            )}
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** TX-02, MC-2: "Order" — recently changed, by due date, by priority. */
function SortSelect({
  value,
  onChange,
}: {
  value: TrackerTaskSort;
  onChange: (sort: TrackerTaskSort) => void;
}) {
  const t = useTranslations('tracker.list');
  const items = TrackerTaskSortSchema.options.map((sort) => ({
    value: sort,
    label: t(`sortBy.${sort}`),
  }));
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const picked = items.find((item) => item.value === next);
        if (picked !== undefined) onChange(picked.value);
      }}
      items={items}
    >
      <SelectTrigger
        size="sm"
        aria-label={t('sort')}
        className={cn(HEADER_SELECT, 'md:w-52')}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
