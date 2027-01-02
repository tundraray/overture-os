'use client';

import { ArrowLeft, ClockIcon } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import { assistantApi } from '@overture-os/client';
import type {
  ActivityEntry,
  ActivityFeedItem,
  ActivityLink,
  ActivityTime,
  ActivityView,
} from '@overture-os/contracts';

import {
  Button,
  fileKindIcon,
  TabError,
  TabLoading,
  TabReloadError,
} from '../../elements';
import {
  isNotFound,
  useKeepAtEnd,
  useResource,
  type Resource,
} from '../../lib';
import {
  useAssistant,
  useReloadOnAnyChange,
  useShellServices,
} from '../../lib/shell';
import { PANEL_TAB_ICON, ShellLink } from '../../shared';
import { DocumentMarkdown } from '../chat/content/document-markdown';
import { FoldedAnswer } from '../tracker/folded-answer';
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
  const { panel } = useShellServices();

  const activity = useResource(
    () => assistantApi.activity(activityId),
    activityId,
    'assistant',
  );

  useReloadOnAnyChange(activity.reload, [threadId]);
  const reading = activity.status === 'loading';
  const title = activity.data?.title;

  useEffect(() => {
    if (reading) return;

    panel.showActivity(title === undefined ? null : { activityId, title });
  }, [panel, activityId, reading, title]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2 shrink-0 self-start"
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
  const titleId = useId();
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
    <div className="flex min-h-0 max-w-160 flex-1 flex-col gap-4">
      {error !== undefined && <TabReloadError onRetry={reload} />}
      <div className="flex shrink-0 flex-col gap-1">
        <h2 id={titleId} className="text-heading font-semibold wrap-break-word">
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
      <p className="max-h-1/2 shrink-0 overflow-y-auto text-ui whitespace-pre-wrap wrap-break-word text-foreground">
        {data.goal}
      </p>
      <Feed activityId={data.id} items={data.feed} labelledBy={titleId} />
      <p className="shrink-0 text-caption text-muted-foreground">
        {t('activity.hint')}
      </p>
    </div>
  );
}

/** How the activity repeats with its next run, what its runs may do and the pause, then why its last run did not start. */
function TimeLines({ time }: { time: ActivityTime }) {
  const t = useTranslations('tracker');
  const refusalText = useRefusalText();
  const { when, nextRunAt, paused, access, lastRefusal } = time;
  const next = useNextRunText()({ state: 'scheduled', nextRunAt });
  const repeats = repeatsText(t, when);
  return (
    <>
      <p className="text-caption wrap-break-word text-muted-foreground tabular-nums">
        {next === null ? repeats : t('task.next', { repeats, when: next })} ·{' '}
        {t(`access.${access}`)}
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

/** What was said and done about the activity, the latest at the bottom, where it opens; it scrolls by itself. */
function Feed({
  activityId,
  items,
  labelledBy,
}: {
  activityId: string;
  items: readonly ActivityFeedItem[];
  labelledBy: string;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  useKeepAtEnd(listRef, activityId, items.length);

  return (
    <ul
      ref={listRef}
      role="list"
      tabIndex={0}
      aria-labelledby={labelledBy}
      className="-mx-2 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto border-y border-border px-2 py-4 focus-inset"
    >
      {items.map((item) => (
        <li
          key={`${item.kind}-${item.kind === 'message' ? item.seq : item.id}`}
          className="flex shrink-0 flex-col gap-1"
        >
          <FeedItem item={item} />
        </li>
      ))}
    </ul>
  );
}

function FeedItem({ item }: { item: ActivityFeedItem }) {
  const time = useFormatter().dateTime(new Date(item.at), 'dayTime');

  switch (item.kind) {
    case 'entry':
      return <Entry entry={item} time={time} />;
    case 'message':
      return <Message message={item} time={time} />;
    case 'run':
      return <Run refusal={item.refusal} time={time} />;
  }
}

/** The user's words as written, with the names of their files, or an answer of the assistant as in the chat. */
function Message({
  message: { author, text, fileNames },
  time,
}: {
  message: Extract<ActivityFeedItem, { kind: 'message' }>;
  time: string;
}) {
  const t = useTranslations('shell.panel.outline');
  const assistant = useAssistant();
  return (
    <>
      <FeedEvent time={time}>
        {author === 'user' ? t('you') : assistant?.name}
      </FeedEvent>
      {text !== '' && (
        <FoldedAnswer>
          {author === 'user' ? (
            <p className="text-ui whitespace-pre-wrap wrap-break-word text-foreground">
              {text}
            </p>
          ) : (
            <DocumentMarkdown text={text} />
          )}
        </FoldedAnswer>
      )}
      {fileNames.map((name, index) => (
        <FileName key={index} name={name} />
      ))}
    </>
  );
}

function FileName({ name }: { name: string }) {
  const Icon = fileKindIcon(name);
  return (
    <span className="flex min-w-0 items-start gap-1 text-caption text-muted-foreground">
      {/* eslint-disable-next-line react-hooks/static-components -- fileKindIcon only selects module-level icon components. */}
      <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 wrap-break-word">{name}</span>
    </span>
  );
}

/** A run at its time: it started, or why it did not. */
function Run({
  refusal,
  time,
}: {
  refusal: Extract<ActivityFeedItem, { kind: 'run' }>['refusal'];
  time: string;
}) {
  const t = useTranslations('shell.panel.activity');
  const refusalText = useRefusalText();
  return refusal === null ? (
    <FeedEvent
      time={time}
      icon={<ClockIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />}
    >
      {t('run')}
    </FeedEvent>
  ) : (
    <FeedEvent time={time} icon={<TrackerStatusGlyph status="failed" />}>
      <span className="text-destructive">{refusalText(refusal)}</span>
    </FeedEvent>
  );
}

function Entry({ entry, time }: { entry: ActivityEntry; time: string }) {
  const t = useTranslations('shell.panel.activity.status');
  return (
    <>
      <FeedEvent
        time={time}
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
    </>
  );
}

/** What the entry is about; a record that is gone or closed to the user is named in words, without a link. */
function EntryLink({ link }: { link: ActivityLink }) {
  const t = useTranslations('shell');
  const Icon = PANEL_TAB_ICON[link.kind === 'chat' ? 'beside' : link.kind];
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
