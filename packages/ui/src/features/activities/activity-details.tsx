'use client';

import { ArrowLeft, type LucideIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';

import { assistantApi } from '@overture-os/client';
import type {
  ActivityEntry,
  ActivityLink,
  ActivityLinkKind,
  ActivityTime,
  ActivityView,
} from '@overture-os/contracts';

import { isNotFound } from '../../admin-errors';
import { Button } from '../../button';
import { useReloadOnAnyChange } from '../../lib/shell/use-reload-on-any-change';
import { TabError } from '../../panel-read';
import { ShellLink } from '../../shell-link';
import { TabLoading, TabReloadError } from '../../tab-state';
import { useResource, type Resource } from '../../use-resource';
import { PANEL_TAB_ICON } from '../shell/workspace/panel-tab-icons';
import { repeatsText } from '../tracker/rule-text';
import { RunProblem } from '../tracker/run-problem';
import { TaskStateLabel, TrackerStatusGlyph } from '../tracker/tracker-status';
import { useNextRunText } from '../tracker/use-next-run-text';
import { useRefusalText } from '../tracker/use-run-problem';

import { ActivityStatusText } from './activity-status-text';
import { awaitedRunOf } from './awaited-run';
import { FeedEvent } from './feed-event';

/** One activity under "Back to list", read-only: the user replies and corrects in the conversation. */
export function ActivityDetails({
  threadId,
  activityId,
  onBack,
}: {
  threadId: string;
  activityId: string;
  onBack: () => void;
}) {
  const t = useTranslations('shell.notice');

  const activity = useResource(
    () => assistantApi.activity(activityId),
    activityId,
    'assistant',
  );

  useReloadOnAnyChange(activity.reload, [threadId]);
  return (
    <div className="flex flex-1 flex-col gap-3">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2 self-start"
        data-activity-focus="back"
        onClick={onBack}
      >
        <ArrowLeft aria-hidden className="size-3.5" />
        {t('toList')}
      </Button>
      <DetailsBody activity={activity} />
    </div>
  );
}

function DetailsBody({ activity }: { activity: Resource<ActivityView> }) {
  const t = useTranslations('shell.panel');
  const { status, data, error, reload } = activity;
  if (status === 'error') {
    return isNotFound(error) ? (
      <p role="status" className="text-ui text-foreground">
        {t('activity.gone')}
      </p>
    ) : (
      <TabError text={t('loadError')} onRetry={reload} />
    );
  }
  if (data === undefined) return <TabLoading />;

  return (
    <div className="flex max-w-160 flex-col gap-4">
      {error !== undefined && <TabReloadError onRetry={reload} />}
      <div className="flex flex-col gap-1">
        <h2 className="text-heading font-semibold wrap-break-word">
          {data.title}
        </h2>
        {awaitedRunOf(data) === null && (
          <p className="flex items-center gap-1 text-caption text-muted-foreground">
            <TrackerStatusGlyph status={data.status} />
            <span>
              <ActivityStatusText status={data.status} />
            </span>
          </p>
        )}
        {data.time !== null && <TimeLines time={data.time} />}
      </div>
      <p className="text-ui whitespace-pre-wrap wrap-break-word text-foreground">
        {data.goal}
      </p>
      <ul className="flex flex-col gap-4 border-t border-border pt-4">
        {data.entries.map((entry) => (
          <Entry key={entry.id} entry={entry} />
        ))}
      </ul>
      <p className="text-caption text-muted-foreground">{t('activity.hint')}</p>
    </div>
  );
}

/** How the activity repeats with its next run or the pause, then why its last run did not start. */
function TimeLines({ time }: { time: ActivityTime }) {
  const t = useTranslations('tracker');
  const refusalText = useRefusalText();
  const { when, nextRunAt, paused, lastRefusal } = time;
  const next = useNextRunText()({ state: 'scheduled', nextRunAt });
  const repeats = repeatsText(t, when);
  return (
    <>
      <p className="text-caption wrap-break-word text-muted-foreground tabular-nums">
        {next === null ? repeats : t('task.next', { repeats, when: next })}
        {paused && (
          <>
            {' '}
            · <TaskStateLabel state="paused" />
          </>
        )}
      </p>
      {lastRefusal !== null && <RunProblem text={refusalText(lastRefusal)} />}
    </>
  );
}

function Entry({ entry }: { entry: ActivityEntry }) {
  const t = useTranslations('shell.panel.activity.status');
  const format = useFormatter();
  return (
    <li className="flex flex-col gap-1">
      <FeedEvent
        time={format.dateTime(new Date(entry.at), 'dayTime')}
        icon={
          entry.status !== null && <TrackerStatusGlyph status={entry.status} />
        }
      >
        {entry.status === null ? undefined : t(entry.status)}
      </FeedEvent>
      <p className="text-ui whitespace-pre-wrap wrap-break-word text-foreground">
        {entry.text}
      </p>
      {entry.links.length > 0 && (
        <ul className="flex flex-col gap-1">
          {entry.links.map((link, index) => (
            <li key={index} className="flex">
              <EntryLink link={link} />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function linkIcon(kind: ActivityLinkKind): LucideIcon {
  switch (kind) {
    case 'chat':
      return PANEL_TAB_ICON.beside;
    default:
      return PANEL_TAB_ICON[kind];
  }
}

/** What the entry is about; a record that is gone or closed to the user is named in words, without a link. */
function EntryLink({ link }: { link: ActivityLink }) {
  const t = useTranslations('shell');
  const Icon = linkIcon(link.kind);
  const icon = <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0" />;
  if (link.state !== 'open') {
    return (
      <span className="flex min-w-0 items-start gap-1 text-caption text-muted-foreground">
        {icon}
        {t(
          link.state === 'deleted'
            ? 'panel.activity.deletedLink'
            : 'panel.activity.closedLink',
          { kind: link.kind },
        )}
      </span>
    );
  }

  return (
    <ShellLink
      href={link.href}
      className="flex min-w-0 items-start gap-1 rounded-sm text-caption text-foreground underline underline-offset-2"
    >
      {icon}
      <span className="min-w-0 wrap-break-word">
        {link.title === '' ? t('thread.untitled') : link.title}
      </span>
    </ShellLink>
  );
}
