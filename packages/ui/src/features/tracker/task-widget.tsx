'use client';

import { useTranslations } from 'use-intl';

import { trackerApi, type FeedView } from '@overture-os/client';
import type { TrackerTaskSummary } from '@overture-os/contracts';

import { useReloadOnAnyChange } from '../../lib/shell/use-reload-on-any-change';
import {
  itemsOfResource,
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
import { useNextRunText } from './use-next-run-text';

type ThreadView = Extract<FeedView, { kind: 'thread' }>;

/** The user's tasks that write into a conversation, as its view names them. */
export const userTasksOf = ({
  trackerTasks,
}: ThreadView): ThreadView['trackerTasks'] =>
  trackerTasks.filter(({ ledBy }) => ledBy === 'user');

/** «Tasks · {N}»: the tasks that write into the conversation; without any the list of tasks is not read. */
export function TaskWidget({
  widget,
  openerId,
}: {
  widget: WidgetItems<{ id: string }>;
  /** The task that opened the conversation. */
  openerId: string | undefined;
}) {
  if (widget.status !== 'ready') return <TasksFrame widget={widget} />;
  if (widget.items.length === 0) return null;

  return (
    <TasksRead ids={widget.items.map(({ id }) => id)} openerId={openerId} />
  );
}

/** The named tasks as they are now: the one that opened the conversation, then by the nearest run, those without one last. */
function TasksRead({
  ids,
  openerId,
}: {
  ids: readonly string[];
  openerId: string | undefined;
}) {
  const list = useResource(() => trackerApi.list(''), 'list', 'tracker');
  useReloadOnAnyChange(list.reload);

  const place = ({ id, nextRunAt }: TrackerTaskSummary): number => {
    if (id === openerId) return -Infinity;

    return nextRunAt === null ? Number.MAX_VALUE : Date.parse(nextRunAt);
  };

  return (
    <TasksFrame
      widget={itemsOfResource(list, (tasks) =>
        tasks
          .filter(({ id }) => ids.includes(id))
          .sort((a, b) => place(a) - place(b)),
      )}
    />
  );
}

function TasksFrame({ widget }: { widget: WidgetItems<TrackerTaskSummary> }) {
  const t = useTranslations('tracker.list');
  return (
    <OverviewWidget
      Icon={TRACKER_ICON}
      heading={t('title')}
      widget={widget}
      count={(tasks) => String(tasks.length)}
    >
      {(tasks) => (
        <OverviewList items={tasks} keyOf={(task) => task.id}>
          {(task) => <TaskRow task={task} />}
        </OverviewList>
      )}
    </OverviewWidget>
  );
}

/** The task's state icon, its title and its next run or state; the row opens the task's tab. */
function TaskRow({ task }: { task: TrackerTaskSummary }) {
  const tState = useTranslations('tracker.state');
  const openTask = useOpenTab('task');
  const controls = usePanelControls();
  const aside = useNextRunText()(task) ?? tState(task.state);

  const row = (
    <RowLine
      icon={<TrackerStatusGlyph status={task.state} />}
      text={task.title}
      aside={aside}
    />
  );

  if (openTask === null) return row;

  return (
    <button
      type="button"
      aria-label={rowName(task.title, aside)}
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
