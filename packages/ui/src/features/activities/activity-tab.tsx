'use client';

import { useEffect, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import { assistantApi, dateGroups } from '@overture-os/client';
import type { ActivitySummary } from '@overture-os/contracts';

import { formatListTime } from '../../formats';
import { useShellServices } from '../../lib/shell/shell-services';
import { useReloadOnAnyChange } from '../../lib/shell/use-reload-on-any-change';
import { TabError } from '../../panel-read';
import { Switch } from '../../switch';
import { TabLoading, TabReloadError } from '../../tab-state';
import { useNow } from '../../use-now';
import { useResource, type Resource } from '../../use-resource';
import { cn } from '../../utils';
import { TrackerStatusGlyph } from '../tracker/tracker-status';
import { useRefusalText } from '../tracker/use-run-problem';

import { ActivityDetails } from './activity-details';
import { ActivityStatusText } from './activity-status-text';
import { awaitedRunOf } from './awaited-run';
import { StatusFilter, type StatusChoice } from './status-filter';

/**
 * What the assistant works on: the list, or one activity in its place. The tab holds the list and its filter while an
 * activity is open, so the way back finds both. `threadId` — the assistant's conversation, whose records re-read it.
 */
export function ActivityTab({
  threadId,
  activityId,
}: {
  threadId: string;
  activityId: string | null;
}) {
  const { panel } = useShellServices();
  const list = useResource(assistantApi.activities, 'activities', 'assistant');
  useReloadOnAnyChange(list.reload, [threadId]);
  const [status, setStatus] = useState<StatusChoice>('all');
  const [scheduledHidden, setScheduledHidden] = useState(false);

  // Where focus goes once the other view is drawn: "Back to list", or the row of the activity left.
  const rootRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    if (focusNext.current === null) return;

    rootRef.current
      ?.querySelector<HTMLElement>(
        `[data-activity-focus="${CSS.escape(focusNext.current)}"]`,
      )
      ?.focus();

    focusNext.current = null;
  }, [activityId]);

  const show = (next: string | null, focus: string): void => {
    focusNext.current = focus;
    panel.open(threadId, { kind: 'activity', activityId: next }, null, null);
  };

  return (
    <div ref={rootRef} className="@container flex flex-1 flex-col">
      {activityId === null ? (
        <ActivityList
          list={list}
          status={status}
          onStatus={setStatus}
          scheduledHidden={scheduledHidden}
          onScheduledHidden={setScheduledHidden}
          onOpen={(id) => show(id, 'back')}
        />
      ) : (
        <ActivityDetails
          threadId={threadId}
          activityId={activityId}
          onBack={() => show(null, activityId)}
        />
      )}
    </div>
  );
}

function ActivityList({
  list,
  status,
  onStatus,
  scheduledHidden,
  onScheduledHidden,
  onOpen,
}: {
  list: Resource<{ activities: ActivitySummary[] }>;
  status: StatusChoice;
  onStatus: (status: StatusChoice) => void;
  scheduledHidden: boolean;
  onScheduledHidden: (hidden: boolean) => void;
  onOpen: (id: string) => void;
}) {
  const t = useTranslations('shell');
  const now = useNow();
  if (list.status === 'error') {
    return <TabError text={t('panel.loadError')} onRetry={list.reload} />;
  }
  if (list.data === undefined) return <TabLoading />;

  const { activities } = list.data;

  const shown = activities
    .filter(
      (activity) =>
        (status === 'all' || activity.status === status) &&
        !(scheduledHidden && (activity.time?.nextRunAt ?? null) !== null),
    )
    .map((activity) => ({
      ...activity,
      activityAt: Date.parse(activity.lastEntry.at),
    }));

  return (
    <div className="flex flex-col gap-3">
      {list.error !== undefined && <TabReloadError onRetry={list.reload} />}
      {activities.length === 0 ? (
        <p className="text-body text-muted-foreground">
          {t('panel.activity.empty')}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <StatusFilter value={status} onChange={onStatus} />
            <label className="flex shrink-0 items-center gap-2 text-ui text-foreground">
              <Switch
                checked={scheduledHidden}
                onCheckedChange={onScheduledHidden}
              />
              {t('panel.activity.hideScheduled')}
            </label>
          </div>
          {shown.length === 0 && (
            <p role="status" className="text-body text-muted-foreground">
              {t('search.empty')}
            </p>
          )}
          {/* One flat list: a row that moves to another day stays the same element and keeps focus. */}
          <div className="flex flex-col">
            {dateGroups(shown, now).flatMap((group) => [
              <h2
                key={group.key}
                className="flex h-6 items-center text-caption text-subtle-foreground not-first:mt-3"
              >
                {t(`dateGroup.${group.key}`)}
              </h2>,
              ...group.entries.map((activity) => (
                <ActivityRow
                  key={activity.id}
                  activity={activity}
                  onOpen={() => onOpen(activity.id)}
                />
              )),
            ])}
          </div>
        </>
      )}
    </div>
  );
}

/** The next run the activity waits for or its status, then the pause and why the last run did not start. */
function RowState({ activity }: { activity: ActivitySummary }) {
  const t = useTranslations('shell.panel.activity');
  const tState = useTranslations('tracker.state');
  const refusalText = useRefusalText();
  const format = useFormatter();
  const { status, time } = activity;
  if (time === null) return <ActivityStatusText status={status} />;

  const { paused, lastRefusal } = time;
  const awaitedRun = awaitedRunOf(activity);
  return (
    <>
      {awaitedRun === null ? (
        <ActivityStatusText status={status} />
      ) : (
        t('scheduled', { time: formatListTime(format, awaitedRun) })
      )}
      {paused && ` · ${tState('paused')}`}
      {lastRefusal !== null && (
        <>
          {' '}
          · <span className="text-destructive">{refusalText(lastRefusal)}</span>
        </>
      )}
    </>
  );
}

function ActivityRow({
  activity,
  onOpen,
}: {
  activity: ActivitySummary;
  onOpen: () => void;
}) {
  const format = useFormatter();
  const time = formatListTime(format, activity.lastEntry.at);
  return (
    <button
      type="button"
      data-activity-focus={activity.id}
      onClick={onOpen}
      className="flex min-h-11 w-full items-start gap-2 rounded-md px-1 py-1.5 text-left focus-inset hover:bg-state-hover"
    >
      <span className="flex h-5 shrink-0 items-center">
        <TrackerStatusGlyph
          status={
            awaitedRunOf(activity) === null ? activity.status : 'scheduled'
          }
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-ui text-foreground',
              activity.status === 'needs_decision' && 'font-semibold',
            )}
          >
            {activity.title}
          </span>
          <span className="hidden shrink-0 text-caption text-muted-foreground tabular-nums @sm:inline">
            {time}
          </span>
        </span>
        <span className="line-clamp-2 text-caption wrap-break-word text-muted-foreground">
          <RowState activity={activity} /> ·{' '}
          <span className="tabular-nums @sm:hidden">{time} · </span>
          {activity.lastEntry.text}
        </span>
      </span>
    </button>
  );
}
