'use client';

import { useTranslations } from 'use-intl';

import { trackerApi } from '@overture-os/client';

import { LoadError } from '../../data-table';
import { useFocusPageTitle } from '../../lib/shell/use-focus-page-title';
import { useReloadOnAnyChange } from '../../lib/shell/use-reload-on-any-change';
import { PageContainer } from '../../page-container';
import { PageHeader } from '../../page-header';
import { useResource } from '../../use-resource';

import { ListSkeleton, TaskList } from './task-list';

/** The user's tasks, recently changed first; read on open and on any conversation's state, row or deletion. */
export function TasksScreen() {
  const t = useTranslations('tracker.list');
  const list = useResource(trackerApi.list, 'tracker', 'tracker');
  useReloadOnAnyChange(list.reload);
  useFocusPageTitle();

  return (
    <PageContainer variant="wide">
      <PageHeader title={t('title')} />
      {list.status === 'error' ? (
        <LoadError message={t('loadFailed')} onRetry={list.reload} />
      ) : list.data === undefined ? (
        <ListSkeleton />
      ) : (
        <TaskList tasks={list.data.tasks} />
      )}
    </PageContainer>
  );
}
