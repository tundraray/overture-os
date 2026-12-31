'use client';

import { ArrowLeftIcon, PlusIcon, XIcon } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';

import { trackerApi } from '@overture-os/client';
import { TRACKER_PATH, trackerTaskPath } from '@overture-os/contracts';

import { isNotFound } from '../../admin-errors';
import { useAppPlatform, useLogger } from '../../app-platform';
import { Button } from '../../button';
import { focusTableRow } from '../../data-table';
import { focusShellTarget } from '../../focus';
import { useShellServices } from '../../lib/shell/shell-services';
import { useAnnounceRefusals } from '../../lib/shell/use-announce-refusals';
import { useFocusPageTitle } from '../../lib/shell/use-focus-page-title';
import { useReloadOnAnyChange } from '../../lib/shell/use-reload-on-any-change';
import { ListWithRecord } from '../../page-container';
import { PageHeader } from '../../page-header';
import { SearchField } from '../../search-field';
import { Skeleton } from '../../skeleton';
import { TabReloadError } from '../../tab-state';
import { ThreadNotice } from '../../thread-notice';
import {
  useDebouncedValue,
  USER_SEARCH_DELAY_MS,
} from '../../use-debounced-value';
import { useResource } from '../../use-resource';
import { cn } from '../../utils';

import { StateFilter, type StateChoice } from './state-filter';
import { TaskDialog } from './task-dialog';
import { TaskPane, useLiveTask } from './task-pane';
import { TaskTable } from './task-table';

/**
 * The user's tasks, recently changed first, and the open one beside them: one screen for `/tasks` and `/tasks/<id>`, so
 * the search, the filter and the list's scroll stay while tasks are opened one after another. The header is as wide as
 * the content card: its 46rem without the padding are the 768 px where `ListWithRecord` puts the parts side by side.
 */
export function TasksScreen({ taskId }: { taskId: string | null }) {
  const t = useTranslations('tracker.list');
  const { navigate } = useAppPlatform();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StateChoice>('all');
  const [adding, setAdding] = useState(false);
  const q = useDebouncedValue(query.trim(), USER_SEARCH_DELAY_MS);
  const list = useResource(() => trackerApi.list(q), q, 'tracker');
  useReloadOnAnyChange(list.reload);
  useFocusPageTitle();
  const { listRef, deletedId } = useFocusAfterClose(taskId);

  const shown = list.data?.filter(
    (task) => filter === 'all' || task.state === filter,
  );

  useAnnounceFound(shown?.length, `${filter} ${q}`);

  // Rows a search brings in are not new refusals: only the whole list is watched.
  useAnnounceRefusals(
    q === ''
      ? list.data?.map(({ id, title, lastRefusal }) => ({
          id,
          title,
          refusal: lastRefusal,
        }))
      : undefined,
    ({ title }, refusal) => ({
      key: 'tracker.list.refused',
      values: { title, reason: { message: `tracker.refusals.${refusal}` } },
    }),
  );

  const search = (
    <SearchField label={t('search')} value={query} onChange={setQuery} />
  );

  return (
    <ListWithRecord
      list={
        <section
          ref={listRef}
          aria-label={t('title')}
          className="flex flex-col gap-3"
        >
          <PageHeader title={t('title')} oneLine>
            {taskId === null && (
              <div className="hidden w-64 md:@[46rem]/header:block">
                {search}
              </div>
            )}
            <div
              className={cn(
                'flex items-center gap-2',
                taskId !== null && 'hidden md:@[46rem]/header:flex',
              )}
            >
              <StateFilter value={filter} onChange={setFilter} />
              <Button
                size="sm"
                aria-label={t('add')}
                className="px-2"
                onClick={() => setAdding(true)}
              >
                <PlusIcon aria-hidden />
                {taskId === null && (
                  <span className="hidden md:@[46rem]/header:inline">
                    {t('add')}
                  </span>
                )}
              </Button>
            </div>
          </PageHeader>
          <TaskDialog
            task={null}
            open={adding}
            onOpenChange={setAdding}
            onSaved={(id) => {
              list.reload();
              navigate(trackerTaskPath(id));
            }}
          />
          <div className={cn(taskId === null && '@3xl/page:hidden')}>
            {search}
          </div>
          {list.status === 'ready' && list.error !== undefined && (
            <TabReloadError text={t('loadFailed')} onRetry={list.reload} />
          )}
          <TaskTable
            list={{ ...list, data: shown }}
            openId={taskId}
            narrowed={q !== '' || filter !== 'all'}
          />
        </section>
      }
      record={
        taskId === null
          ? null
          : {
              id: taskId,
              content: (
                <OpenTask
                  id={taskId}
                  onChanged={list.reload}
                  onClose={() => navigate(TRACKER_PATH)}
                  onDeleted={() => {
                    deletedId.current = taskId;
                    list.reload();
                    navigate(TRACKER_PATH, { replace: true });
                  }}
                />
              ),
            }
      }
    />
  );
}

/** Once the open task closes, focus returns to its row, or to the page's title when the row is gone. */
function useFocusAfterClose(taskId: string | null) {
  const logger = useLogger();
  const listRef = useRef<HTMLElement>(null);
  const openId = useRef(taskId);
  // The deleted task's row stays until the list is read again.
  const deletedId = useRef<string | null>(null);

  useEffect(() => {
    const closed = openId.current;
    openId.current = taskId;
    if (closed === null || taskId !== null) return;
    if (
      closed === deletedId.current ||
      listRef.current === null ||
      !focusTableRow(listRef.current, closed)
    ) {
      focusShellTarget('page-title', logger);
    }
  }, [taskId, logger]);

  return { listRef, deletedId };
}

/** Announces how many tasks a new search or filter found once they are read; `count` is `undefined` until then. */
function useAnnounceFound(count: number | undefined, choice: string): void {
  const { announcer } = useShellServices();
  const announced = useRef(choice);

  const announce = useEffectEvent(() => {
    if (count !== undefined) {
      announcer.getState().announce('tracker.list.found', { count });
    }
  });

  const read = count !== undefined;

  useEffect(() => {
    if (!read || announced.current === choice) return;

    announced.current = choice;
    announce();
  }, [read, choice]);
}

const focusOnMount = (element: HTMLElement | null): void => element?.focus();

/** The task beside the list; in a narrow card "Back to list" stands in place of the cross. */
function OpenTask({
  id,
  onChanged,
  onClose,
  onDeleted,
}: {
  id: string;
  onChanged: () => void;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const t = useTranslations('tracker.task');
  const task = useLiveTask(id);

  const back = (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={t('back')}
      className="@3xl/page:hidden"
      onClick={onClose}
    >
      <ArrowLeftIcon aria-hidden />
    </Button>
  );

  if (isNotFound(task.error)) return <ThreadNotice variant="task-not-found" />;
  if (task.status === 'error') {
    return (
      <>
        {back}
        <ThreadNotice variant="task-load-error" onRetry={task.reload} />
      </>
    );
  }
  if (task.data === undefined) {
    return (
      <>
        {back}
        <TaskSkeleton />
      </>
    );
  }

  return (
    <TaskPane
      task={task.data}
      stale={task.error !== undefined}
      onChanged={() => {
        task.reload();
        onChanged();
      }}
      onDeleted={onDeleted}
      titleRef={focusOnMount}
      before={back}
      after={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('close')}
          className="@max-3xl/page:hidden"
          onClick={onClose}
        >
          <XIcon aria-hidden />
        </Button>
      }
    />
  );
}

/** Loading: the title, the line of the time and the last answer as skeletons. */
function TaskSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-3">
      <Skeleton aria-hidden className="h-5 w-1/2" />
      <Skeleton aria-hidden className="h-3 w-2/5" />
      <Skeleton aria-hidden className="mt-3 h-4 w-4/5" />
      <Skeleton aria-hidden className="h-4 w-3/5" />
    </div>
  );
}
