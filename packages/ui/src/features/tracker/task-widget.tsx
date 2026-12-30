'use client';

import { useTranslations } from 'use-intl';

import { trackerApi, type FeedView } from '@overture-os/client';

import {
  OverviewList,
  OverviewWidget,
  ROW_BUTTON,
  RowLine,
  rowName,
  type WidgetItems,
} from '../../overview-widget';
import { TRACKER_ICON } from '../../tracker-icon';
import { useResource } from '../../use-resource';
import { usePanelControls } from '../chat/cards/compact-card';
import { useOpenTab } from '../chat/feed/feed-context';

import { TrackerStatusGlyph } from './tracker-status';

/** The task that opened a conversation, as its view names it. */
type LinkedTask = NonNullable<
  Extract<FeedView, { kind: 'thread' }>['trackerTask']
>;

/** «Task»: the task that opened the conversation, its title from the view at once; no count. */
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

/** The task's row: its state icon comes with one read of the task while the row stands; the row opens its tab. */
function TaskRow({ task }: { task: LinkedTask }) {
  const tState = useTranslations('tracker.state');
  const openTask = useOpenTab('task');
  const controls = usePanelControls();
  const state = useResource(() => trackerApi.get(task.id), task.id, 'tracker')
    .data?.state;
  const row = (
    <RowLine
      icon={state === undefined ? null : <TrackerStatusGlyph status={state} />}
      text={task.title}
      aside=""
    />
  );
  if (openTask === null) return row;
  return (
    <button
      type="button"
      aria-label={rowName(task.title, state === undefined ? '' : tState(state))}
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
