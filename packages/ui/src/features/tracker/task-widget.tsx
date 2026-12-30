'use client';

import { useTranslations } from 'use-intl';

import type { FeedView } from '@overture-os/client';

import {
  OverviewList,
  OverviewWidget,
  ROW_BUTTON,
  RowLine,
  rowName,
  type WidgetItems,
} from '../../overview-widget';
import { TRACKER_ICON } from '../../tracker-icon';
import { usePanelControls } from '../chat/cards/compact-card';
import { useOpenTab } from '../chat/feed/feed-context';

import { useTrackerTask } from './task-card';
import { TrackerStatusGlyph } from './tracker-status';

/** The tracker task a conversation works on, as its view names it. */
type LinkedTask = NonNullable<
  Extract<FeedView, { kind: 'thread' }>['trackerTask']
>;

/** «Task»: the tracker task the conversation works on, its title from the view at once; no count. */
export function TaskWidget({ widget }: { widget: WidgetItems<LinkedTask> }) {
  const t = useTranslations('shell.panel.overview');
  return (
    <OverviewWidget Icon={TRACKER_ICON} heading={t('task')} widget={widget}>
      {(tasks) => (
        <OverviewList items={tasks} keyOf={(task) => task.id}>
          {(task) => <TaskRow task={task} />}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}

/** The task's row: its status icon comes with one read of the task while the row stands; the row opens its tab. */
function TaskRow({ task }: { task: LinkedTask }) {
  const tStatus = useTranslations('tracker.status');
  const openTask = useOpenTab('task');
  const controls = usePanelControls();
  const status = useTrackerTask(task.id).data?.status;
  const row = (
    <RowLine
      icon={
        status === undefined ? null : <TrackerStatusGlyph status={status} />
      }
      text={task.title}
      aside=""
    />
  );
  if (openTask === null) return row;
  return (
    <button
      type="button"
      aria-label={rowName(
        task.title,
        status === undefined ? '' : tStatus(status),
      )}
      aria-controls={controls}
      onClick={(event) =>
        openTask(
          { kind: 'task', taskId: task.id, name: task.title },
          event.currentTarget,
        )
      }
      className={ROW_BUTTON}
    >
      {row}
    </button>
  );
}
